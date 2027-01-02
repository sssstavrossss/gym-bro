using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text.Json;
using GymBro.Api.Ai;
using GymBro.Api.Profiles;
using ModelContextProtocol.Client;
using ModelContextProtocol.Protocol;

namespace GymBro.Api.Tests;

/// <summary>Saving where the app shows no cards but can ask the person itself (README → Connected AIs → Saving a draft takes the person's yes).</summary>
public sealed partial class ConnectedAiTests
{
    private const string NoCards = "text/html";

    private const string Cards = "text/html;profile=mcp-app";

    private const string SaidNo = "They said no, so nothing was changed. Ask what they want instead.";

    private const string SaidNothing = "They gave no answer, so nothing was changed. Ask again only when they want it. If they saw no question, it can't be done from here, and nothing of it waits in Gym Bro: they put it in there themselves.";

    /// <summary>
    /// One sign-in can serve several apps: Claude Code uses the one made in Claude. So what the app says it can show
    /// decides who gets to save, and never what the app calls itself.
    /// </summary>
    [Theory]
    // A key, and Claude Code's own sign-in: the AI saves once they said yes to it.
    [InlineData(null, null, null, false, AiYes.InWords)]
    [InlineData(null, "claude-code", Cards, true, AiYes.InWords)]
    [InlineData(AiClient.ClaudeCodeId, "claude-code", null, true, AiYes.InWords)]
    // A chat that draws cards, or doesn't say what it can do: the card's button saves.
    [InlineData(AiClient.ClaudeId, null, null, false, AiYes.OnCard)]
    [InlineData(AiClient.ClaudeId, "claude-code", null, false, AiYes.OnCard)]
    [InlineData(AiClient.ClaudeId, "claude-code", Cards, false, AiYes.OnCard)]
    [InlineData(AiClient.ClaudeId, "claude-code", Cards, true, AiYes.OnCard)]
    [InlineData(AiClient.ChatGptId, null, null, false, AiYes.OnCard)]
    [InlineData("https://ai.example/client.json", null, null, false, AiYes.OnCard)]
    // No cards, but it can ask them: its own window does.
    [InlineData(AiClient.ClaudeId, "claude-code", null, true, AiYes.InApp)]
    [InlineData(AiClient.ClaudeId, "anything else", null, true, AiYes.InApp)]
    [InlineData(AiClient.ClaudeId, null, NoCards, true, AiYes.InApp)]
    [InlineData(AiClient.ChatGptId, null, null, true, AiYes.InApp)]
    public async Task Who_gets_to_save_goes_by_what_the_app_can_show(string? signedInFrom, string? callsItself, string? draws, bool asks, AiYes yes)
    {
        using var person = await SignIn("ai-save-yes");
        var (connection, key) = await Connect(person);
        await Allow(person, connection, "food", "training", "plans", "meals");
        await SignedInFrom(signedInFrom, connection);
        await using var ai = await Open(key, AppThat(draws is null ? null : new { mimeTypes = new[] { draws } }, asks ? new Window() : null, callsItself));

        await SaysYes(ai, person, yes);
    }

    [Theory]
    [InlineData("""{"mimeTypes":"text/html;profile=mcp-app"}""")]
    [InlineData("""{"mimeTypes":[7,null]}""")]
    [InlineData("""{}""")]
    [InlineData("""true""")]
    public async Task An_app_that_says_it_wrong_draws_no_cards(string cards)
    {
        using var person = await SignIn("ai-save-wrong");
        var (connection, key) = await Connect(person);
        await Allow(person, connection, "food", "training", "plans", "meals");
        await SignedInFrom(AiClient.ClaudeId, connection);
        await using var asks = await Open(key, AppThat(JsonDocument.Parse(cards).RootElement, new Window()));
        await SaysYes(asks, person, AiYes.InApp);
        await using var doesnt = await Open(key, AppThat(JsonDocument.Parse(cards).RootElement));
        await SaysYes(doesnt, person, AiYes.OnCard);
    }

    /// <summary>An older app can't be asked this way, and one that only opens web pages can't show the question.</summary>
    [Fact]
    public async Task An_app_that_cant_show_the_question_keeps_the_card()
    {
        using var person = await SignIn("ai-save-old");
        var (connection, key) = await Connect(person);
        await Allow(person, connection, "food", "training", "plans", "meals");
        await SignedInFrom(AiClient.ClaudeId, connection);

        var older = AppThat(asks: new Window());
        older.ProtocolVersion = "2025-11-25";
        await using var old = await Open(key, older);
        await SaysYes(old, person, AiYes.OnCard);

        var pages = new McpClientOptions { Capabilities = new ClientCapabilities { Elicitation = new ElicitationCapability { Url = new() } } };
        await using var opens = await Open(key, pages);
        await SaysYes(opens, person, AiYes.OnCard);
    }

    [Fact]
    public async Task A_meal_is_logged_once_they_say_yes_in_their_app()
    {
        var user = TestData.NewUser("ai-ask-meal");
        using var person = await SetUp(user);
        var rice = CatalogueFood($"{Word()}, kokt", 130);
        await Save([rice]);
        var window = new Window();
        await using var ai = await Asking(person, window);
        var made = await Ask(ai, "prepare_meal", Foods(new { id = $"food:{rice.Id}", amount = 150, unit = "g", guessed = true }, new { name = "Kimchi", amount = 2, unit = "slice", kcal = 20, proteinG = 1, carbsG = 2.4, fatG = 0.3 }));
        Assert.Contains("call ask_to_log_meal with this `id`", Date(made, "toUseIt"));
        var id = TheMeal(made);
        var before = await InLog(user);

        window.Answer = "decline";
        Assert.Equal(SaidNo, await Text(ai, "ask_to_log_meal", id));
        window.Answer = "cancel";
        Assert.Equal(SaidNothing, await Text(ai, "ask_to_log_meal", id));
        Assert.Equal(before, await InLog(user));

        window.Answer = "accept";
        Assert.Equal("logged", Date(await Ask(ai, "ask_to_log_meal", id), "state"));
        Assert.Equal([$"29 12:00 {rice.Name} 150 g 195", "29 12:00 Kimchi 2 slice 20"], (await InLog(user)).Except(before).OrderByDescending(row => row.Contains(rice.Name)));
        Assert.Equal(Enumerable.Repeat($"Log Meal for today at 12:00? {rice.Name} (150 g, guessed); Kimchi (2 × slice, estimate). 215 kcal and 16 g protein.", 3), window.Questions);

        // There's nothing left to ask, so it says how things stand.
        var after = await InLog(user);
        Assert.Equal("In your log. Undo takes it out again.", Date(await Ask(ai, "ask_to_log_meal", id), "says"));
        Assert.Equal(3, window.Questions.Count);
        Assert.Equal(after, await InLog(user));

        window.Questions.Clear();
        window.Answer = "decline";
        Assert.Equal(SaidNo, await Text(ai, "ask_to_log_meal", id, ("undo", true)));
        Assert.Equal(after, await InLog(user));
        window.Answer = "accept";
        Assert.Equal("draft", Date(await Ask(ai, "ask_to_log_meal", id, ("undo", true)), "state"));
        Assert.Equal(before, await InLog(user));
        Assert.Equal(Enumerable.Repeat("Undo Meal for today at 12:00? Undo takes it out again.", 2), window.Questions);
        Assert.Equal(["log_meal", "prepare_meal", "undo_meal"], await Did(person));
    }

    [Fact]
    public async Task A_weigh_in_is_logged_once_they_say_yes_in_their_app()
    {
        using var person = await SetUp(TestData.NewUser("ai-ask-weigh"));
        var window = new Window();
        await using var ai = await Asking(person, window);

        // Their yes is to the number that stands out too, so it isn't asked about a second time.
        var made = await Ask(ai, "prepare_weigh_in", Scale(69));
        Assert.Contains("call ask_to_log_weigh_in with this `id`", Date(made, "toUseIt"));
        window.Answer = "decline";
        Assert.Equal(SaidNo, await Text(ai, "ask_to_log_weigh_in", TheWeighIn(made)));
        Assert.Equal(["28 80"], await Weighed(person));
        window.Answer = "accept";
        Assert.Equal("logged In your log. Undo takes it out again.", Stands(await Ask(ai, "ask_to_log_weigh_in", TheWeighIn(made))));
        Assert.Equal(["28 80", "29 69"], await Weighed(person));
        Assert.Equal(Enumerable.Repeat("Log 69.0 kg for today? 11.0 kg under your trend. Is that right?", 2), window.Questions);

        window.Questions.Clear();
        Assert.Equal("draft", Date(await Ask(ai, "ask_to_log_weigh_in", TheWeighIn(made), ("undo", true)), "state"));
        Assert.Equal(["28 80"], await Weighed(person));
        Assert.Equal(["Undo 69.0 kg for today? Undo takes it out again."], window.Questions);
        Assert.Equal(["log_weigh_in", "prepare_weigh_in", "undo_weigh_in"], await Did(person));
    }

    [Fact]
    public async Task A_plan_is_saved_once_they_say_yes_in_their_app()
    {
        var user = TestData.NewUser("ai-ask-plan");
        using var person = await SetUp(user);
        await MakePlan(person);
        var window = new Window();
        await using var ai = await Asking(person, window);
        factory.Clock.UtcNow = Now.AddMinutes(5);
        var made = await Ask(ai, "draft_plan", ShorterWithMoreBack);
        Assert.Contains("call ask_to_save_plan with this `draft`", Date(made, "toUseIt"));
        var draft = ("draft", (object?)Date(made, "draft"));
        var before = await Standing(user);

        window.Answer = "decline";
        Assert.Equal(SaidNo, await Text(ai, "ask_to_save_plan", draft));
        Assert.Equal(before, await Standing(user));
        window.Answer = "accept";
        Assert.Equal("saved", Date(await Ask(ai, "ask_to_save_plan", draft), "state"));
        Assert.NotEqual(before, await Standing(user));
        Assert.Equal(Enumerable.Repeat($"Save Upper / Lower as your plan, on Monday, Tuesday, Thursday and Friday? {string.Join(" ", Strings(made, "onceMade"))}", 2), window.Questions);

        window.Questions.Clear();
        Assert.Equal("draft", Date(await Ask(ai, "ask_to_save_plan", draft, ("undo", true)), "state"));
        Assert.Equal(["Undo saving Upper / Lower? The plan it took over from, if there was one, runs again. Your training goes back to how it was, unless you changed it since."], window.Questions);
        Assert.Equal(["draft_plan", "save_plan", "undo_plan"], await Did(person));
    }

    [Fact]
    public async Task A_swap_is_saved_once_they_say_yes_in_their_app()
    {
        var user = TestData.NewUser("ai-ask-swap");
        using var person = await SignInAs(user);
        await MakePlan(person);
        var window = new Window();
        await using var ai = await Asking(person, window);
        factory.Clock.UtcNow = Now.AddMinutes(5);
        var made = await Ask(ai, "prepare_swap", Swaps(("Barbell Squat", "leg press", "Lower A"), ("Pullups", "chin-ups", null)));
        Assert.Contains("call ask_to_save_swap with this `change`", Date(made, "toUseIt"));
        var change = ("change", (object?)Date(made, "change"));
        var before = await Standing(user);

        window.Answer = "decline";
        Assert.Equal(SaidNo, await Text(ai, "ask_to_save_swap", change));
        Assert.Equal(before, await Standing(user));
        window.Answer = "accept";
        Assert.Equal("saved", Date(await Ask(ai, "ask_to_save_swap", change), "state"));
        Assert.NotEqual(before, await Standing(user));
        Assert.Equal(2, window.Questions.Count);
        Assert.All(window.Questions, question =>
        {
            Assert.StartsWith("Change Upper / Lower? ", question);
            Assert.Contains("Leg Press instead of Barbell Squat in Lower A", question);
            Assert.Contains("Chin-Up instead of Pullups in Upper ", question);
            Assert.EndsWith(" Same sets, reps and rest. What you've logged stays.", question);
        });

        window.Questions.Clear();
        Assert.Equal("draft", Date(await Ask(ai, "ask_to_save_swap", change, ("undo", true)), "state"));
        Assert.Contains("Barbell Squat comes back instead of Leg Press in Lower A", Assert.Single(window.Questions));
        Assert.Equal(["prepare_swap", "save_swap", "undo_swap"], await Did(person));
    }

    /// <summary>What they said yes to has to be what gets saved.</summary>
    [Fact]
    public async Task Theyre_asked_again_when_it_changed_while_they_were_asked()
    {
        using var person = await SetUp(TestData.NewUser("ai-ask-again"));
        var window = new Window { Answer = "accept" };
        await using var ai = await Asking(person, window);
        var id = TheWeighIn(await Ask(ai, "prepare_weigh_in", Scale(79.6m)));
        window.Meanwhile = async () =>
        {
            window.Meanwhile = null;
            await Weigh(person, 29, 79.9m);
            window.Answer = "decline";
        };
        Assert.Equal(SaidNo, await Text(ai, "ask_to_log_weigh_in", id));
        Assert.Equal(["Log 79.6 kg for today?", "Log 79.6 kg for today? Takes the place of 79.9 kg, already there today."], window.Questions);
        Assert.Equal(["28 80", "29 79.9"], await Weighed(person));
    }

    /// <summary>A food counts as it is when it's logged, so that's what the question has.</summary>
    [Fact]
    public async Task A_food_changed_since_is_asked_about_as_it_is_now()
    {
        var user = TestData.NewUser("ai-ask-changed");
        using var person = await SetUp(user);
        var mine = await Made(person, "/api/foods", Bar(300));
        var window = new Window { Answer = "accept" };
        await using var ai = await Asking(person, window);
        var id = TheMeal(await Ask(ai, "prepare_meal", Foods(new { id = $"food:{mine}", amount = 50, unit = "g" }, Estimate("Coffee", 30))));
        await Change(400);
        window.Meanwhile = async () =>
        {
            window.Meanwhile = null;
            await Change(500);
        };
        Assert.Equal("logged", Date(await Ask(ai, "ask_to_log_meal", id), "state"));
        Assert.Equal(
            ["Log Meal for today at 12:00? My bar (50 g); Coffee (1 × serving, estimate). 230 kcal and 5 g protein.", "Log Meal for today at 12:00? My bar (50 g); Coffee (1 × serving, estimate). 280 kcal and 5 g protein."],
            window.Questions);
        Assert.Contains("29 12:00 My bar 50 g 250", await InLog(user));

        // Once it's gone there's nothing to say yes to.
        window.Questions.Clear();
        await Text(ai, "ask_to_log_meal", id, ("undo", true));
        Assert.True((await person.DeleteAsync($"/api/foods/{mine}")).IsSuccessStatusCode);
        Assert.Equal("stale A food in it was changed in Gym Bro since, so it can't be logged. Ask for it again.", await StateOf(ai, "ask_to_log_meal", id));
        Assert.Single(window.Questions);

        async Task Change(int kcal) => Assert.True((await person.PutAsJsonAsync($"/api/foods/{mine}", Bar(kcal))).IsSuccessStatusCode);

        static object Bar(int kcal) => new { name = "My bar", kcalPer100 = kcal, proteinPer100 = 10, fatPer100 = 3, carbsPer100 = 50, basis = "g" };
    }

    [Fact]
    public async Task A_food_they_left_out_on_a_card_isnt_asked_about()
    {
        using var person = await SetUp(TestData.NewUser("ai-ask-left-out"));
        var window = new Window();
        await using var ai = await Asking(person, window);
        var id = TheMeal(await Ask(ai, "prepare_meal", Foods(Estimate("Soup", 300), Estimate("Bread", 90))));
        await Text(ai, "log_meal", id, ("amounts", new[] { 1, 0 }));
        await Text(ai, "undo_meal", id);
        await Text(ai, "ask_to_log_meal", id);
        Assert.Equal(["Log Meal for today at 12:00? Soup (1 × serving, estimate). 300 kcal and 0 g protein."], window.Questions);
    }

    [Fact]
    public async Task A_weigh_in_that_moves_says_which_day_it_leaves()
    {
        using var person = await SetUp(TestData.NewUser("ai-ask-moves"));
        var window = new Window { Answer = "accept" };
        await using var ai = await Asking(person, window);
        var id = TheWeighIn(await Ask(ai, "prepare_weigh_in", Scale(79.6m)));
        await Text(ai, "ask_to_log_weigh_in", id);
        factory.Clock.UtcNow = Now.AddMinutes(5);
        await Text(ai, "ask_to_log_weigh_in", TheWeighIn(await Ask(ai, "prepare_weigh_in", [.. Scale(79.6m), ("date", "2026-12-27"), ("insteadOf", id.Value)])));
        Assert.Equal("Log 79.6 kg for Sun 27 Dec? Moves it here from today.", window.Questions[1]);
        Assert.Equal(["27 79.6", "28 80"], await Weighed(person));
    }

    /// <summary>A name can hold what a terminal acts on, and what turns a line around. An emoji is cut whole.</summary>
    [Fact]
    public async Task A_question_is_plain_text()
    {
        using var person = await SetUp(TestData.NewUser("ai-ask-plain"));
        var window = new Window();
        await using var ai = await Asking(person, window);
        await Text(ai, "ask_to_log_meal", TheMeal(await Ask(ai, "prepare_meal", Foods(Estimate("So\u001b[2Kup \u202elack 0", 300), Estimate($"{new string('a', 58)}🍜🍜", 90)))));
        Assert.Equal([$"Log Meal for today at 12:00? So[2Kup lack 0 (1 × serving, estimate); {new string('a', 58)}… (1 × serving, estimate). 390 kcal and 0 g protein."], window.Questions);
    }

    /// <summary>An answer that comes with no question, or with another one, is no yes.</summary>
    [Theory]
    [InlineData(null)]
    [InlineData("another question")]
    public async Task An_answer_nobody_was_asked_for_saves_nothing(string? question)
    {
        using var person = await SetUp(TestData.NewUser("ai-ask-unasked"));
        var window = new Window { Answer = "decline" };
        await using var ai = await Asking(person, window);
        var id = TheWeighIn(await Ask(ai, "prepare_weigh_in", Scale(79.6m)));
        var answered = await ai.CallToolAsync(new CallToolRequestParams
        {
            Name = "ask_to_log_weigh_in",
            Arguments = new Dictionary<string, JsonElement> { [id.Name] = JsonSerializer.SerializeToElement(id.Value) },
            InputResponses = new Dictionary<string, InputResponse> { ["yes"] = InputResponse.FromElicitResult(new ElicitResult { Action = "accept" }) },
            RequestState = question,
        });
        Assert.Equal(SaidNo, Assert.IsType<TextContentBlock>(Assert.Single(answered.Content)).Text);
        Assert.Equal(["Log 79.6 kg for today?"], window.Questions);
        Assert.Equal(["28 80"], await Weighed(person));
    }

    /// <summary>Only "accept" is a yes, whatever else an app sends back.</summary>
    [Theory]
    [InlineData("""{"action":"accept"}""", true)]
    [InlineData("""{"action":"yes"}""")]
    [InlineData("""{"action":""}""")]
    [InlineData("""{"action":null}""")]
    [InlineData("""{"action":true}""")]
    [InlineData("""{"content":{"yes":true}}""")]
    [InlineData("""{}""")]
    [InlineData("""[]""")]
    [InlineData("""null""")]
    [InlineData("""7""")]
    public async Task An_answer_thats_no_yes_saves_nothing(string answer, bool saves = false)
    {
        using var person = await SetUp(TestData.NewUser("ai-ask-no-yes"));
        await using var ai = await Asking(person, new Window());
        var id = TheWeighIn(await Ask(ai, "prepare_weigh_in", Scale(79.6m)));
        // Some of these the server turns down as a whole.
        _ = await Record.ExceptionAsync(async () => await ai.CallToolAsync(new CallToolRequestParams
        {
            Name = "ask_to_log_weigh_in",
            Arguments = new Dictionary<string, JsonElement> { [id.Name] = JsonSerializer.SerializeToElement(id.Value) },
            InputResponses = new Dictionary<string, InputResponse> { ["yes"] = new() { RawValue = JsonDocument.Parse(answer).RootElement } },
            RequestState = Convert.ToHexStringLower(SHA256.HashData("Log 79.6 kg for today?"u8)),
        }));
        Assert.Equal(saves ? ["28 80", "29 79.6"] : ["28 80"], await Weighed(person));
    }

    /// <summary>An app can call what it wasn't offered, as from a list another app was given on the same sign-in.</summary>
    [Theory]
    [InlineData(null)]
    [InlineData(AiClient.ClaudeId)]
    public async Task What_asks_changes_nothing_where_nobody_can_be_asked(string? signedInFrom)
    {
        var user = TestData.NewUser("ai-ask-nobody");
        using var person = await SetUp(user);
        await MakePlan(person);
        var (connection, key) = await Connect(person);
        await Allow(person, connection, "food", "training", "plans", "meals");
        await SignedInFrom(signedInFrom, connection);
        await using var ai = await Open(key);
        var before = (Plans: await Standing(user), Log: await InLog(user), Weight: await Weighed(person));

        foreach (var (tool, what) in await OneOfEach(ai))
        {
            Assert.Equal("This app can't ask them, so nothing was changed. They do it in Gym Bro.", await Refused(ai, tool, what));
        }

        Assert.Equal(before.Plans, await Standing(user));
        Assert.Equal(before.Log, await InLog(user));
        Assert.Equal(before.Weight, await Weighed(person));
    }

    [Fact]
    public async Task What_asks_sees_no_more_than_what_it_asks_for()
    {
        var user = TestData.NewUser("ai-ask-off");
        using var person = await SetUp(user);
        await MakePlan(person);
        var window = new Window { Answer = "accept" };
        await using var ai = await Asking(person, window);
        var all = await OneOfEach(ai);
        var connection = (await Listed(person)).Single().GetProperty("id").GetGuid();
        await Allow(person, connection, "food", "training");
        foreach (var (tool, what) in all)
        {
            Assert.StartsWith("The person has not let this connection prepare ", await Refused(ai, tool, what));
        }

        Assert.Empty(window.Questions);
    }

    /// <summary>An app shows 4,000 characters of a question at most.</summary>
    [Fact]
    public async Task The_longest_question_is_asked_in_full_and_in_the_persons_units()
    {
        var user = TestData.NewUser("ai-ask-long");
        using var person = await SetUp(user);
        Assert.True((await person.PutAsJsonAsync("/api/profile/settings", new { foodUnit = "oz" })).IsSuccessStatusCode);
        var window = new Window { Answer = "accept" };
        await using var ai = await Asking(person, window);
        var foods = Enumerable.Range(0, AiLimits.FoodsInMeal).Select(nr => new { name = $"{nr:00} {new string('w', 290)}", amount = 1234.56, unit = "g", kcal = 100, proteinG = 1, carbsG = 1, fatG = 1, fromMenu = true }).ToArray<object>();
        await Text(ai, "ask_to_log_meal", TheMeal(await Ask(ai, "prepare_meal", Foods(foods))));
        // The same again: its question says what's already there too.
        await Text(ai, "ask_to_log_meal", TheMeal(await Ask(ai, "prepare_meal", Foods(foods))));
        Assert.Equal(2, window.Questions.Count);
        Assert.Contains("00 wwww", window.Questions[0]);
        Assert.Contains("www… (43.5 oz, menu); 01 w", window.Questions[0]);
        Assert.Contains("Your log already has ", window.Questions[1]);
        Assert.All(window.Questions, question =>
        {
            Assert.InRange(question.Length, 1000, 4000);
            Assert.DoesNotContain('\n', question);
        });
    }

    [Theory]
    [InlineData(113.4, "g", "oz", "4 oz")]
    [InlineData(250, "ml", "oz", "8.5 fl oz")]
    [InlineData(150.5, "g", "g", "150.5 g")]
    [InlineData(250, "ml", "g", "250 ml")]
    public void A_foods_amount_is_told_in_the_persons_unit(double amount, string unit, string setting, string told) =>
        Assert.Equal(told, FoodUnits.Text((decimal)amount, unit, setting));

    /// <summary>What a chat with a yes of this kind is offered, and what its AI is told to do about one.</summary>
    private static async Task SaysYes(McpClient ai, HttpClient person, AiYes yes)
    {
        const string card = """["app"]""";
        var saving = yes == AiYes.InWords ? """["model","app"]""" : card;
        var offered = (await ai.ListToolsAsync()).Where(tool => tool.ProtocolTool.Annotations?.ReadOnlyHint != true || tool.Name.StartsWith("check_", StringComparison.Ordinal))
            .Select(tool => (tool.Name, tool.ProtocolTool.Meta!["ui"]!["visibility"]!.ToJsonString())).Order();
        Assert.Equal(
            [
                .. yes == AiYes.InApp ? AskingTools.Select(tool => (tool, """["model"]""")) : [],
                ("check_meal", card), ("check_plan", card), ("check_swap", card), ("check_weigh_in", card), ("log_meal", saving), ("log_weigh_in", saving), ("save_plan", saving), ("save_swap", saving),
                ("undo_meal", saving), ("undo_plan", saving), ("undo_swap", saving), ("undo_weigh_in", saving),
            ],
            offered);

        await MakePlan(person);
        var draft = Date(await Ask(ai, "draft_plan", EverythingAsked), "toUseIt")!;
        var swap = Date(await Ask(ai, "prepare_swap", Swaps(("Barbell Squat", "leg press", "Lower A"))), "toUseIt")!;
        Assert.Equal(yes == AiYes.OnCard, draft.Contains("The person saves it with Save plan on the card."));
        Assert.Equal(yes == AiYes.OnCard, swap.Contains("The person saves it with Save change on the card."));
        Assert.Equal(yes == AiYes.InWords, draft.Contains("Ask whether to save it"));
        Assert.Equal(yes == AiYes.InWords, swap.Contains("Ask whether to save it"));
        Assert.Equal(yes == AiYes.InApp, draft.Contains("ask_to_save_plan"));
        Assert.Equal(yes == AiYes.InApp, swap.Contains("ask_to_save_swap"));
    }

    /// <summary>One of each thing that can be saved, with the tool that asks about it.</summary>
    private static async Task<List<(string Tool, (string Name, object? Value) What)>> OneOfEach(McpClient ai) =>
    [
        ("ask_to_log_meal", TheMeal(await Ask(ai, "prepare_meal", Foods(Estimate("Soup", 300))))),
        ("ask_to_log_weigh_in", TheWeighIn(await Ask(ai, "prepare_weigh_in", Scale(79.6m)))),
        ("ask_to_save_plan", await Draft(ai, ShorterWithMoreBack)),
        ("ask_to_save_swap", await Change(ai, ("Barbell Squat", "leg press", "Lower A"))),
    ];

    private static async Task<IEnumerable<string?>> Did(HttpClient person) =>
        (await Calls(person, (await Listed(person)).Single().GetProperty("id").GetGuid())).Select(call => Date(call, "tool")).Order();

    /// <summary>Claude Code on a sign-in made in Claude: no cards, but a window to ask in.</summary>
    private async Task<McpClient> Asking(HttpClient person, Window window)
    {
        var (connection, key) = await Connect(person);
        await Allow(person, connection, "food", "training", "plans", "meals");
        await SignedInFrom(AiClient.ClaudeId, connection);
        return await Open(key, AppThat(asks: window));
    }

    private static McpClientOptions AppThat(object? draws = null, Window? asks = null, string? callsItself = null) => new()
    {
        ClientInfo = callsItself is null ? null : new Implementation { Name = callsItself, Version = "1" },
        Capabilities = draws is null ? null : new ClientCapabilities { Extensions = new Dictionary<string, object> { ["io.modelcontextprotocol/ui"] = JsonSerializer.SerializeToElement(draws) } },
        Handlers = asks is null ? new() : new() { ElicitationHandler = async (question, _) => await asks.PutAsync(question!) },
    };

    /// <summary>The window of an AI's app that puts our question to the person, and what they do with it.</summary>
    private sealed class Window
    {
        public string Answer { get; set; } = "cancel";

        /// <summary>What else happens while the question is up.</summary>
        public Func<Task>? Meanwhile { get; set; }

        public List<string> Questions { get; } = [];

        public async Task<ElicitResult> PutAsync(ElicitRequestParams question)
        {
            Assert.Empty(question.RequestedSchema!.Properties);
            Questions.Add(question.Message);
            var answer = Answer;
            await (Meanwhile?.Invoke() ?? Task.CompletedTask);
            return new ElicitResult { Action = answer };
        }
    }
}
