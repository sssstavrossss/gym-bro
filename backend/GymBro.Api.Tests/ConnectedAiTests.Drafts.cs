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
        Assert.False(draft.GetProperty("saved").GetBoolean());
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
        Assert.Equal(["areas to go easy on"], Strings(JsonDocument.Parse(hidden).RootElement, "leftOut"));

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

    private static List<string> Exercises(JsonElement plan) =>
        [.. plan.GetProperty("workouts").EnumerateArray().Select(workout => $"{workout.GetProperty("name")} {workout.GetProperty("minutes")} {workout.GetProperty("exercises").GetRawText()}")];
}
