using System.Globalization;
using System.Net.Http.Json;
using System.Text.Json;
using GymBro.Api.Data;
using GymBro.Api.Training;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using ModelContextProtocol.Client;

namespace GymBro.Api.Tests;

/// <summary>A plan drafted by talking (README → Connected AIs).</summary>
public sealed partial class ConnectedAiTests
{
    private static readonly string[] NothingHurts = [];

    /// <summary>All a plan needs, for a person Gym Bro knows nothing about.</summary>
    private static readonly (string Name, object? Value)[] EverythingAsked =
    [
        ("days", new[] { "Monday", "Wednesday", "Friday" }), ("goEasyOn", NothingHurts), ("minutes", 60), ("goal", "muscle"), ("experience", "some"), ("equipment", new[] { "full gym" }),
    ];

    [Fact]
    public async Task Drafting_a_plan_is_off_until_its_switched_on_and_needs_training_too()
    {
        using var person = await SignIn("ai-draft-right");
        var (id, key) = await Connect(person);
        await using var ai = await Open(key);
        Assert.DoesNotContain("plans", Rights(await Listed(person)));
        Assert.StartsWith("The person has not let this connection prepare plans. They can turn it on", await Refused(ai, "draft_plan", EverythingAsked));

        await Allow(person, id, "plans");
        Assert.StartsWith("The person has not let this connection see their training. They can turn it on", await Refused(ai, "draft_plan", EverythingAsked));

        await Allow(person, id, "food");
        Assert.StartsWith("The person has not let this connection see their training or prepare plans. They can turn both on", await Refused(ai, "draft_plan", EverythingAsked));

        await Allow(person, id, "training", "plans");
        await Text(ai, "draft_plan", EverythingAsked);
        Assert.Equal(["draft_plan"], (await Calls(person, id)).Select(call => call.GetProperty("tool").GetString()));
    }

    [Fact]
    public async Task A_draft_takes_what_was_said_and_the_rest_from_the_app()
    {
        using var person = await SignIn("ai-draft");
        await MakePlan(person);
        await using var ai = await Drafting(person);
        var known = (await Ask(ai, "get_plan")).GetProperty("newPlansStartFrom");
        Assert.Equal("""{"minutesAtMost":60,"experience":"some","equipment":["full gym"],"growFirst":[],"goEasyOn":[]}""", known.GetRawText());

        var draft = await Ask(ai, "draft_plan", ("days", new[] { "mon", "Tuesday", "thursdays", "Fri" }), ("goEasyOn", new[] { "shoulder" }), ("minutes", 45), ("growFirst", new[] { "Back" }));
        Assert.Equal("Upper / Lower", draft.GetProperty("name").GetString());
        Assert.Equal(["Monday", "Tuesday", "Thursday", "Friday"], Strings(draft, "days"));
        Assert.Equal(["4 days a week", "45 min at most", "back first", "easy on shoulders"], Strings(draft, "said"));
        Assert.Equal(["muscle", "some lifting experience", "full gym"], Strings(draft, "fromGymBro"));
        Assert.Equal(
            [
                "It starts today, Tuesday 29 December, with Upper A.",
                "It takes over from Upper / Lower, which moves to Past plans with its history.",
                "Your training, which the next plan starts from, will say 45 min at most, back first and easy on shoulders.",
            ],
            Strings(draft, "onceMade"));
        Assert.Equal(["2026-12-29", "2026-12-31", "2027-01-01", "2027-01-04"], draft.GetProperty("workouts").EnumerateArray().Select(workout => Date(workout, "firstOn")));
        Assert.All(draft.GetProperty("workouts").EnumerateArray(), workout =>
        {
            Assert.InRange(workout.GetProperty("minutes").GetInt32(), 1, 45);
            Assert.Equal(workout.GetProperty("exercises").EnumerateArray().Sum(exercise => exercise.GetProperty("sets").GetInt32()), workout.GetProperty("sets").GetInt32());
        });
        var back = draft.GetProperty("setsAWeek").EnumerateArray().Single(muscle => muscle.GetProperty("name").GetString() == "back");
        Assert.True(back.GetProperty("now").GetInt32() > 0);
        Assert.True(back.GetProperty("draft").GetInt32() > 0);
        Assert.Equal("draft", draft.GetProperty("state").GetString());
        Assert.Equal(["back"], Strings(draft, "growFirst"));
        Assert.True(back.GetProperty("first").GetBoolean());
        Assert.DoesNotContain(draft.GetProperty("setsAWeek").EnumerateArray(), muscle => muscle.GetProperty("name").GetString() != "back" && muscle.TryGetProperty("first", out _));
        Assert.False(draft.TryGetProperty("leftOut", out _));
    }

    [Fact]
    public async Task A_draft_is_the_plan_the_app_makes_from_the_same_answers_and_saves_nothing()
    {
        var user = TestData.NewUser("ai-draft-same");
        using var person = await SignInAs(user);
        await using var ai = await Drafting(person);
        var draft = await Ask(ai, "draft_plan", [("days", new[] { "Monday", "Tuesday", "Thursday", "Friday" }), .. EverythingAsked[1..], ("growFirst", new[] { "back" })]);
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            Assert.False(await db.TrainingPlans.AnyAsync(plan => plan.UserId == user));
            Assert.False(await db.Profiles.AnyAsync(profile => profile.UserId == user && profile.TrainingMinutes != null));
        }

        Assert.All(draft.GetProperty("setsAWeek").EnumerateArray(), muscle => Assert.False(muscle.TryGetProperty("now", out _)));
        Assert.Single(Strings(draft, "onceMade"), line => line!.StartsWith("It ", StringComparison.Ordinal));

        await MakePlan(person, priorities: ["muscle:back"]);
        var made = (await Ask(ai, "get_plan")).GetProperty("plans")[0];
        Assert.Equal(draft.GetProperty("name").GetString(), made.GetProperty("name").GetString());
        Assert.Equal(Exercises(draft), Exercises(made));
    }

    [Theory]
    [InlineData("hyrox", new[] { 0, 2, 5 }, "gym", new[] { "knees" }, new string[0])]
    [InlineData("strength", new[] { 0, 1, 2, 4, 5 }, "home", new[] { "shoulders", "lower back" }, new[] { "group:arms" })]
    [InlineData("fitness", new[] { 3 }, "dumbbells", new string[0], new string[0])]
    public async Task A_draft_from_what_the_app_has_is_the_plan_the_app_made_from_it(string goal, int[] weekdays, string kit, string[] easy, string[] priorities)
    {
        using var person = await SignIn("ai-draft-known");
        await using var ai = await Drafting(person);
        var saved = await person.PutAsJsonAsync("/api/plan", new
        {
            goal, weekdays, minutes = 50, experience = "experienced", equipment = new[] { kit },
            goEasy = easy.Select(area => area.Replace(' ', '-')), priorities, warmUp = true, coolDown = true, timeZone = "Europe/Athens",
        });
        Assert.True(saved.IsSuccessStatusCode, await saved.Content.ReadAsStringAsync());

        var days = weekdays.Select(day => ((DayOfWeek)((day + 1) % 7)).ToString());
        var draft = await Ask(ai, "draft_plan", ("days", days), ("goEasyOn", NothingHurts));
        var made = (await Ask(ai, "get_plan")).GetProperty("plans")[0];
        Assert.Equal(Exercises(made), Exercises(draft));
        Assert.Equal(made.GetProperty("name").GetString(), draft.GetProperty("name").GetString());
        Assert.All(draft.GetProperty("setsAWeek").EnumerateArray(), muscle => Assert.Equal(muscle.GetProperty("now").GetInt32(), muscle.GetProperty("draft").GetInt32()));
        Assert.DoesNotContain(Strings(draft, "onceMade"), line => line!.StartsWith("Your training", StringComparison.Ordinal));
    }

    [Fact]
    public async Task What_neither_the_person_nor_the_app_said_is_asked_for_in_one_go()
    {
        using var person = await SignIn("ai-draft-ask");
        await using var ai = await Drafting(person);
        var asked = await Refused(ai, "draft_plan", EverythingAsked[..2]);
        Assert.All(["`goal`", "`minutes`", "`experience`", "`equipment`"], name => Assert.Contains(name, asked));
        Assert.DoesNotContain("`minutes`", await Refused(ai, "draft_plan", EverythingAsked[..3]));
        Assert.StartsWith("`goEasyOn` is missing. What hurts or needs care, from: shoulders,", await Refused(ai, "draft_plan", EverythingAsked[0]));
        Assert.StartsWith("`days` is missing.", await Refused(ai, "draft_plan", [("days", null), .. EverythingAsked[1..]]));
        var both = await Refused(ai, "draft_plan");
        Assert.Contains("`days` is missing.", both);
        Assert.Contains("`goEasyOn` is missing.", both);
    }

    [Theory]
    [InlineData("days", "Someday", "`days` can't be \"Someday\". Use one of these: Monday, Tuesday, Wednesday, Thursday, Friday, Saturday, Sunday.")]
    [InlineData("goEasyOn", "neck", "`goEasyOn` can't be \"neck\". Use one of these: shoulders, elbows, wrists, lower back, hips, knees, ankles.")]
    [InlineData("equipment", "bands", "`equipment` can't be \"bands\". Use one of these: full gym, home gym, dumbbells, kettlebells, body weight.")]
    [InlineData("growFirst", "neck", "`growFirst` can't be \"neck\". Use one of these: chest, back,")]
    [InlineData("goal", "abs", "`goal` can't be \"abs\". Use one of these: muscle, strength, fitness, Hyrox.")]
    [InlineData("minutes", 47, "Time per workout is 10 to 120 minutes, in steps of 5.")]
    public async Task A_word_the_setup_doesnt_have_is_refused_with_the_ones_it_has(string name, object value, string why)
    {
        using var person = await SignIn("ai-draft-word");
        await using var ai = await Drafting(person);
        object asked = value is string word && name != "goal" ? new[] { word } : value;
        Assert.StartsWith(why, await Refused(ai, "draft_plan", [.. EverythingAsked.Where(ask => ask.Name != name), (name, asked)]));
    }

    [Fact]
    public async Task Every_muscle_and_part_the_setup_has_can_be_said_and_is_offered()
    {
        using var person = await SignIn("ai-draft-words");
        await using var ai = await Drafting(person);
        var offered = (await ai.ListToolsAsync()).Single(tool => tool.Name == "draft_plan").JsonSchema.GetProperty("properties").GetProperty("growFirst").GetProperty("description").GetString()!;
        var lists = TrainingNumbers.Current.Priorities;
        var areas = new Dictionary<string, string> { ["upper"] = "upper body", ["lower"] = "lower body", ["front"] = "front of body", ["rear"] = "back of body" };
        var words = lists.Muscles.Select(item => item.Id.Replace('-', ' ')).Concat(lists.Groups.Select(item => item.Id)).Concat(lists.Areas.Select(item => areas[item.Id])).Distinct().ToList();
        foreach (var word in words)
        {
            Assert.Contains(word, offered);
            Assert.Contains($"{word} first", Strings(await Ask(ai, "draft_plan", [.. EverythingAsked, ("growFirst", new[] { word })]), "said"));
        }
    }

    [Fact]
    public async Task A_saved_area_to_go_easy_on_needs_the_notes_switch()
    {
        using var person = await SignIn("ai-draft-easy");
        var (id, key) = await Connect(person);
        var saved = await person.PutAsJsonAsync("/api/plan", new { goal = "muscle", weekdays = new[] { 0, 2, 4 }, minutes = 60, experience = "some", equipment = new[] { "gym" }, goEasy = new[] { "knees" }, timeZone = "UTC" });
        Assert.True(saved.IsSuccessStatusCode, await saved.Content.ReadAsStringAsync());
        await Allow(person, id, "training", "plans");
        await using var ai = await Open(key);
        Assert.Equal(["life events", "areas to go easy on"], Strings(await Ask(ai, "get_plan"), "leftOut"));
        var days = ("days", (object?)new[] { "Monday", "Wednesday", "Friday" });
        var hidden = await Text(ai, "draft_plan", days, ("goEasyOn", NothingHurts));
        Assert.DoesNotContain("knees", hidden);
        Assert.DoesNotContain("worthKnowing", hidden);
        Assert.Equal(["life events", "areas to go easy on"], Strings(JsonDocument.Parse(hidden).RootElement, "leftOut"));

        await Allow(person, id, "training", "plans", "notes");
        Assert.Equal(["knees"], Strings((await Ask(ai, "get_plan")).GetProperty("newPlansStartFrom"), "goEasyOn"));
        var shown = await Ask(ai, "draft_plan", days, ("goEasyOn", new[] { "wrists" }));
        Assert.Contains("easy on wrists", Strings(shown, "said"));
        Assert.Contains("easy on knees", Strings(shown, "fromGymBro"));
        Assert.Contains("easy on wrists and knees", Strings(shown, "onceMade")[^1]);
        // It's still kept to with the switch off: the exercises are the same.
        Assert.Equal(Exercises(JsonDocument.Parse(hidden).RootElement), Exercises(await Ask(ai, "draft_plan", days, ("goEasyOn", NothingHurts))));

        var fine = await Ask(ai, "draft_plan", days, ("goEasyOn", NothingHurts), ("fineAgain", new[] { "knees" }));
        Assert.Contains("knees fine again", Strings(fine, "said"));
        Assert.Contains("nothing to go easy on", Strings(fine, "onceMade")[^1]);
        Assert.NotEqual(Exercises(shown), Exercises(fine));
    }

    [Fact]
    public async Task Without_the_notes_switch_nothing_hints_at_an_area_to_go_easy_on()
    {
        using var person = await SignIn("ai-draft-hint");
        var (id, key) = await Connect(person);
        var saved = await person.PutAsJsonAsync("/api/plan", new { goal = "muscle", weekdays = new[] { 0, 2, 4 }, minutes = 60, experience = "some", equipment = new[] { "gym" }, goEasy = new[] { "knees" }, timeZone = "UTC" });
        Assert.True(saved.IsSuccessStatusCode, await saved.Content.ReadAsStringAsync());
        await using var ai = await Open(key);
        (string, object?)[] asks = [("days", new[] { "Monday", "Wednesday", "Friday" }), ("goEasyOn", NothingHurts), ("growFirst", new[] { "quads" })];
        const string NoQuads = "Nothing in it trains quads as a main muscle";

        // Any gym has something for the quads, so saying there's nothing would give the knees away.
        await Allow(person, id, "training", "plans");
        var hidden = await Ask(ai, "draft_plan", asks);
        Assert.DoesNotContain(NoQuads, hidden.GetRawText());
        Assert.DoesNotContain("easy on", hidden.GetRawText().Replace("areas to go easy on", "", StringComparison.Ordinal));

        // What's missing for another reason is still told, and the reason isn't the hidden one.
        var bodyweight = await Ask(ai, "draft_plan", [.. asks[..2], ("growFirst", new[] { "forearms", "quads" }), ("equipment", new[] { "body weight" })]);
        Assert.Equal(["Nothing in it trains forearms as a main muscle: no exercise fits the equipment and the time."], Strings(bodyweight, "worthKnowing"));

        await Allow(person, id, "training", "plans", "notes");
        Assert.StartsWith($"{NoQuads}: no exercise fits the equipment, the areas to go easy on and the time.", Strings(await Ask(ai, "draft_plan", asks), "worthKnowing")[0]);
    }

    [Theory]
    [InlineData("away", "none", 28, 3, "Every plan waits until Mon 4 Jan.")]
    [InlineData("sick", "rest", 31, 1, "Every plan waits from Thu 31 Dec until Sat 2 Jan.")]
    [InlineData("race", "10k", 30, 30, "")]
    public async Task A_draft_starts_when_Train_would_have_it_start(string kind, string mode, int from, int to, string why)
    {
        using var person = await SignIn("ai-draft-start");
        var (id, key) = await Connect(person);
        var told = await person.PostAsJsonAsync("/api/life", new { kind, from = Dec(from), to = to < from ? new DateOnly(2027, 1, to) : Dec(to), mode });
        Assert.True(told.IsSuccessStatusCode, await told.Content.ReadAsStringAsync());
        await using var ai = await Open(key);
        (string, object?)[] asks = [("days", new[] { "Monday", "Tuesday", "Thursday", "Friday" }), .. EverythingAsked[1..]];

        await Allow(person, id, "training", "plans");
        var hidden = await Ask(ai, "draft_plan", asks);
        Assert.Equal(["life events", "areas to go easy on"], Strings(hidden, "leftOut"));
        Assert.Equal("Some of its first days aren't the usual ones. The reason is under notes and life events, which is switched off.", Strings(hidden, "onceMade")[1]);

        await Allow(person, id, "training", "plans", "notes");
        var draft = await Ask(ai, "draft_plan", asks);
        Assert.Equal(Dates(hidden), Dates(draft));
        var said = Strings(draft, "onceMade");
        Assert.StartsWith(why, said[1]);

        await MakePlan(person);
        var next = (await Ask(ai, "get_next_workout")).GetProperty("workouts")[0];
        var days = next.GetProperty("comingDays").EnumerateArray().Select(day => (Date(day, "on"), day.GetProperty("workout").GetString()))
            .Prepend((Date(next, "on"), next.GetProperty("workout").GetString())).ToList();
        Assert.Equal(days, Dates(draft).OrderBy(day => day.On, StringComparer.Ordinal).Take(days.Count));
        var first = DateOnly.Parse(days[0].Item1!, CultureInfo.InvariantCulture);
        Assert.Equal($"It starts {(first == Dec(29) ? "today, " : "")}{first.ToString("dddd d MMMM", CultureInfo.InvariantCulture)}{(first == Dec(29) ? "," : "")} with {days[0].Item2}.", said[0]);
    }

    [Theory]
    [InlineData("Mon-Fri")]
    [InlineData("Monday, Wednesday, Friday")]
    [InlineData("Mon Wed")]
    [InlineData("Monthly")]
    [InlineData("sus")]
    [InlineData("sss")]
    public async Task One_day_is_one_word(string said)
    {
        using var person = await SignIn("ai-draft-day");
        await using var ai = await Drafting(person);
        Assert.StartsWith($"`days` can't be \"{said}\". Use one of these:", await Refused(ai, "draft_plan", [("days", new[] { said }), .. EverythingAsked[1..]]));
    }

    [Fact]
    public async Task The_same_thing_said_twice_or_in_another_order_is_said_once_and_changes_nothing()
    {
        using var person = await SignIn("ai-draft-twice");
        await MakePlan(person, priorities: ["muscle:back", "muscle:chest"]);
        await using var ai = await Drafting(person);
        var draft = await Ask(ai, "draft_plan", ("days", new[] { "Mon", "tues", "Weds", "Thurs", "monday" }), ("goEasyOn", new[] { "knee", "knees" }), ("growFirst", new[] { "chest", "back" }));
        Assert.Equal(["Monday", "Tuesday", "Wednesday", "Thursday"], Strings(draft, "days"));
        Assert.Equal("easy on knees", Strings(draft, "said")[^1]);
        Assert.Equal("Your training, which the next plan starts from, will say easy on knees.", Strings(draft, "onceMade")[^1]);
    }

    [Theory]
    [InlineData(new[] { "chest", "back", "abs", "biceps", "triceps", "quads" }, "That's more than `growFirst` takes. Name fewer: the ones that matter most to them.")]
    [InlineData(new[] { "upper body", "legs", "core" }, "Those are all the muscles there are, so nothing would come first. Name fewer in `growFirst`, or leave it empty.")]
    public async Task Too_much_to_grow_first_is_refused_in_the_tools_own_words(string[] parts, string why)
    {
        using var person = await SignIn("ai-draft-grow");
        await using var ai = await Drafting(person);
        Assert.Equal(why, await Refused(ai, "draft_plan", [.. EverythingAsked, ("growFirst", parts)]));
    }

    [Theory]
    [InlineData("days", "Monday", "`days` has to be a list of words. The days they train, like Monday.")]
    [InlineData("days", new[] { 1, 3 }, "`days` has to be a list of words. The days they train, like Monday.")]
    [InlineData("minutes", "an hour", "`minutes` has to be a whole number. The longest a workout may take,")]
    [InlineData("goal", new[] { "muscle" }, "`goal` has to be text. muscle, strength,")]
    public async Task An_answer_in_another_form_says_which_one_and_how(string name, object value, string why)
    {
        using var person = await SignIn("ai-draft-form");
        await using var ai = await Drafting(person);
        Assert.StartsWith(why, await Refused(ai, "draft_plan", [.. EverythingAsked.Where(ask => ask.Name != name), (name, value)]));
        Assert.StartsWith("`withSets` has to be true or false. List every set", await Refused(ai, "get_workouts", ("withSets", "all")));
    }

    [Fact]
    public async Task A_draft_runs_beside_a_plan_of_another_kind()
    {
        using var person = await SignIn("ai-draft-beside");
        var cardio = await person.PutAsJsonAsync("/api/plan", new
        {
            kind = "cardio", name = "Running", weekdays = new[] { 1, 5 }, log = "sets", workouts = new[] { new { name = "Easy run", minutes = 40 }, new { name = "Long run", minutes = 60 } }, add = true, timeZone = "UTC",
        });
        Assert.True(cardio.IsSuccessStatusCode, await cardio.Content.ReadAsStringAsync());
        await using var ai = await Drafting(person);
        var draft = await Ask(ai, "draft_plan", EverythingAsked);
        Assert.Equal(["It starts Wednesday 30 December with Full body A.", "It runs beside Running."], Strings(draft, "onceMade").Take(2));
    }

    [Fact]
    public async Task A_hyrox_draft_doesnt_grow_a_muscle_first()
    {
        using var person = await SignIn("ai-draft-hyrox");
        await MakePlan(person, priorities: ["muscle:back"]);
        await using var ai = await Drafting(person);
        var hyrox = EverythingAsked.Select(ask => ask.Name == "goal" ? ("goal", (object?)"hyrox") : ask).ToArray();
        Assert.StartsWith("A Hyrox plan can't grow a muscle first.", await Refused(ai, "draft_plan", [.. hyrox, ("growFirst", new[] { "back" })]));
        var draft = await Ask(ai, "draft_plan", hyrox);
        Assert.Equal("hybrid", draft.GetProperty("kind").GetString());
        Assert.DoesNotContain("back first", draft.GetRawText());
        Assert.Contains("It runs beside Upper / Lower.", Strings(draft, "onceMade"));
    }

    private async Task<McpClient> Drafting(HttpClient person)
    {
        var (id, key) = await Connect(person);
        await Allow(person, id, "training", "notes", "plans");
        return await Open(key);
    }

    private static List<string?> Strings(JsonElement item, string name) => [.. item.GetProperty(name).EnumerateArray().Select(value => value.GetString())];

    private static List<(string? On, string? Workout)> Dates(JsonElement draft) =>
        [.. draft.GetProperty("workouts").EnumerateArray().Select(workout => (Date(workout, "firstOn"), workout.GetProperty("name").GetString()))];

    private static List<string> Exercises(JsonElement plan) =>
        [.. plan.GetProperty("workouts").EnumerateArray().Select(workout => $"{workout.GetProperty("name")} {workout.GetProperty("minutes")} {workout.GetProperty("exercises").GetRawText()}")];
}
