using System.Net.Http.Json;
using System.Text.Json;
using GymBro.Api.Ai;
using ModelContextProtocol.Client;

namespace GymBro.Api.Tests;

/// <summary>Swapping an exercise by talking (README → Connected AIs).</summary>
public sealed partial class ConnectedAiTests
{
    [Fact]
    public async Task A_swap_in_a_draft_changes_that_exercise_and_nothing_else()
    {
        using var person = await SignIn("ai-swap");
        await using var ai = await Drafting(person);
        var before = await Ask(ai, "draft_plan", EverythingAsked);
        var after = await Swapped(ai, EverythingAsked, ("squats", "hack squats", null));

        Assert.False(before.TryGetProperty("swapped", out _));
        Assert.Equal("""[{"from":"Barbell Squat","to":"Hack Squat"}]""", after.GetProperty("swapped").GetRawText());
        var row = Row(after, "Full body A", "Hack Squat");
        Assert.Equal("Barbell Squat", row.GetProperty("insteadOf").GetString());
        Assert.Equal(
            Exercises(before),
            Exercises(after).Select(workout => workout.Replace(row.GetRawText(), Row(before, "Full body A", "Barbell Squat").GetRawText(), StringComparison.Ordinal)));
        Assert.False(after.TryGetProperty("worthKnowing", out _));
    }

    [Theory]
    [InlineData("Barbell Squat", "leg press", "Leg Press")]
    [InlineData("romanian deadlifts", "bulgarian split squats", "Split Squat with Dumbbells")]
    [InlineData("Barbell Squat", "reverse lunges", "Dumbbell Rear Lunge")]
    [InlineData("pull ups", "chin ups", "Chin-Up")]
    // Its library name has another word in the middle.
    [InlineData("Seated Dumbbell Press", "arnold press", "Arnold Dumbbell Press")]
    public async Task An_everyday_name_finds_the_exercise(string from, string to, string found)
    {
        using var person = await SignIn("ai-swap-name");
        await using var ai = await Drafting(person);
        var swap = Assert.Single((await Swapped(ai, EverythingAsked, (from, to, null))).GetProperty("swapped").EnumerateArray());
        Assert.Equal(found, swap.GetProperty("to").GetString());
    }

    [Theory]
    [InlineData("bench press", "dips", null, "Which one is \"bench press\"? Barbell Bench Press - Medium Grip, Dumbbell Bench Press.")]
    [InlineData("Plank", "unicorns", null, "Gym Bro has no exercise called \"unicorns\". These fit instead of Plank: Dead Bug, ")]
    [InlineData("squats", "Squat (Barbell)", null, "\"squats\" and \"Squat (Barbell)\" are both Barbell Squat in Gym Bro. Ask what they want instead.")]
    [InlineData("squats", "leg press", "Leg day", "There's no workout called \"Leg day\" in it. It has Full body A and Full body B.")]
    [InlineData("squats", " ", null, "Each swap needs the name of the exercise to take out in `from`, and of the one to put in in `to`.")]
    public async Task A_swap_that_isnt_clear_is_asked_about(string from, string to, string? workout, string why)
    {
        using var person = await SignIn("ai-swap-ask");
        await using var ai = await Drafting(person);
        Assert.StartsWith(why, await Refused(ai, "draft_plan", Swapping(EverythingAsked, (from, to, workout))));
    }

    [Fact]
    public async Task A_draft_takes_only_so_many_swaps()
    {
        using var person = await SignIn("ai-swap-many");
        await using var ai = await Drafting(person);
        var why = await Refused(ai, "draft_plan", Swapping(EverythingAsked, [.. Enumerable.Repeat(("squats", "leg press", (string?)null), 21)]));
        Assert.Equal("Up to 20 swaps fit at once. They can change the rest in Gym Bro once these are saved.", why);
    }

    [Fact]
    public async Task An_exercise_in_several_workouts_is_swapped_in_all_of_them_unless_one_is_named()
    {
        using var person = await SignIn("ai-swap-both");
        await using var ai = await Drafting(person);
        (string, object?)[] asks = [.. EverythingAsked[..^1], ("equipment", new[] { "body weight" })];

        var everywhere = await Swapped(ai, asks, ("pushups", "Incline Push-Up", null));
        Assert.Equal("""[{"from":"Pushups","to":"Incline Push-Up"}]""", everywhere.GetProperty("swapped").GetRawText());
        Assert.All(["Full body A", "Full body B"], workout => Row(everywhere, workout, "Incline Push-Up"));

        var one = await Swapped(ai, asks, ("pushups", "Incline Push-Up", "full body b"));
        Assert.Equal("""[{"from":"Pushups","to":"Incline Push-Up","in":["Full body B"]}]""", one.GetProperty("swapped").GetRawText());
        Row(one, "Full body A", "Pushups");
        Row(one, "Full body B", "Incline Push-Up");
    }

    [Fact]
    public async Task Later_swaps_go_on_from_the_ones_before()
    {
        using var person = await SignIn("ai-swap-again");
        await using var ai = await Drafting(person);
        var twice = await Swapped(ai, EverythingAsked, ("squats", "hack squats", null), ("hack squats", "leg press", null), ("plank", "dead bug", null));
        Assert.Equal("""[{"from":"Barbell Squat","to":"Leg Press"},{"from":"Plank","to":"Dead Bug"}]""", twice.GetProperty("swapped").GetRawText());

        var back = await Swapped(ai, EverythingAsked, ("squats", "hack squats", null), ("hack squats", "Barbell Squat", null));
        Assert.False(back.TryGetProperty("swapped", out _));
        Assert.Equal(Exercises(await Ask(ai, "draft_plan", EverythingAsked)), Exercises(back));
    }

    [Fact]
    public async Task What_couldnt_be_swapped_is_said()
    {
        using var person = await SignIn("ai-swap-says");
        await using var ai = await Drafting(person);
        var draft = await Swapped(ai, EverythingAsked, ("leg press", "hack squats", null), ("pullups", "chin-up", "Full body A"), ("dumbbell lunges", "Pullups", null));
        Assert.False(draft.TryGetProperty("swapped", out _));
        Assert.Equal(
            [
                "It has no Leg Press, so there was nothing to swap.",
                "Full body A has no Pullups, so there was nothing to swap.",
                "Full body B already has Pullups, so it keeps Dumbbell Lunges.",
            ],
            Strings(draft, "worthKnowing"));

        // With nothing else for it in the plan, a muscle that should grow keeps the exercise it has.
        var last = await Swapped(ai, TrapsFirst, ("Dumbbell Shrug", "Hammer Curls", null));
        Assert.Contains(Strings(last, "worthKnowing"), line => line!.EndsWith(" keeps Dumbbell Shrug: Gym Bro puts it there for what should grow first.", StringComparison.Ordinal));
    }

    private static (string, object?)[] TrapsFirst =>
        [("days", new[] { "Monday", "Tuesday", "Wednesday", "Friday", "Saturday" }), .. EverythingAsked[1..], ("growFirst", new[] { "traps", "quads" })];

    /// <summary>#604: the priority used to bring its own exercise back.</summary>
    [Fact]
    public async Task An_exercise_a_priority_brought_in_is_swapped_like_any_other()
    {
        using var person = await SignIn("ai-swap-priority");
        await using var ai = await Drafting(person);
        var draft = await Swapped(ai, TrapsFirst, ("Dumbbell Shrug", "Barbell Shrug", null));
        Assert.Equal("""[{"from":"Dumbbell Shrug","to":"Barbell Shrug"}]""", draft.GetProperty("swapped").GetRawText());
        Assert.DoesNotContain(
            draft.GetProperty("workouts").EnumerateArray().SelectMany(workout => workout.GetProperty("exercises").EnumerateArray()),
            item => item.GetProperty("name").GetString() == "Dumbbell Shrug");
        Assert.False(draft.TryGetProperty("worthKnowing", out _));
    }

    [Fact]
    public async Task Whats_worth_knowing_about_a_swap_is_said_and_it_still_goes_in()
    {
        using var person = await SignIn("ai-swap-care");
        await using var ai = await Drafting(person);
        (string, object?)[] sore = [EverythingAsked[0], ("goEasyOn", new[] { "shoulders" }), .. EverythingAsked[2..]];
        var press = await Swapped(ai, sore, ("Barbell Squat", "overhead press", null));
        Assert.Contains("Standing Military Press works your shoulders hard, and you asked to go easy on them.", Strings(press, "worthKnowing"));
        Row(press, "Full body A", "Standing Military Press");
        // One Gym Bro never picks itself, so it only has the ones like it to go by.
        Assert.Contains("Barbell Shoulder Press may be hard on your shoulders, and you asked to go easy on them.", Strings(await Swapped(ai, sore, ("Barbell Squat", "Barbell Shoulder Press", null)), "worthKnowing"));
        Assert.DoesNotContain("Hammer Curls", string.Join(' ', Strings(await Swapped(ai, sore, ("Barbell Squat", "Hammer Curls", null)), "worthKnowing")));

        (string, object?)[] back = [EverythingAsked[0], ("goEasyOn", new[] { "lower back" }), .. EverythingAsked[2..]];
        Assert.Contains("Romanian Deadlift works your lower back hard, and you asked to go easy on it.", Strings(await Swapped(ai, back, ("squats", "Romanian Deadlift", null)), "worthKnowing"));

        (string, object?)[] dumbbells = [.. EverythingAsked[..^1], ("equipment", new[] { "dumbbells" })];
        Assert.Contains("Hack Squat needs a machine, and that isn't in the plan's equipment.", Strings(await Swapped(ai, dumbbells, ("goblet squats", "Hack Squat", null)), "worthKnowing"));

        (string, object?)[] calves = [EverythingAsked[0], EverythingAsked[1], ("minutes", 30), .. EverythingAsked[3..], ("growFirst", new[] { "calves" })];
        Assert.Contains("With what's swapped, nothing in it trains calves as a main muscle.", Strings(await Swapped(ai, calves, ("standing calf raises", "Hammer Curls", null)), "worthKnowing"));
    }

    [Fact]
    public async Task Without_the_notes_switch_a_swap_doesnt_name_an_area_to_go_easy_on()
    {
        using var person = await SignIn("ai-swap-notes");
        var (id, key) = await Connect(person);
        await PlanWithSoreShoulders(person);
        await Allow(person, id, "training", "plans");
        await using var ai = await Open(key);
        var asks = Swapping([("days", new[] { "Monday", "Wednesday", "Friday" }), ("goEasyOn", NothingHurts)], ("Barbell Squat", "Barbell Shoulder Press", null));
        var hidden = await Text(ai, "draft_plan", asks);
        Assert.Contains("Barbell Shoulder Press", hidden);
        Assert.DoesNotContain("your shoulders", hidden);

        var fits = await Ask(ai, "get_swaps", ("exercise", "plank"));
        Assert.False(fits.TryGetProperty("easyOn", out _));
        Assert.Equal(["what to go easy on"], Strings(fits, "leftOut"));
        Assert.Equal(["knees"], Strings(await Ask(ai, "get_swaps", ("exercise", "plank"), ("goEasyOn", new[] { "knees" })), "easyOn"));

        await Allow(person, id, "training", "plans", "notes");
        Assert.Contains("your shoulders", await Text(ai, "draft_plan", asks));
        Assert.Equal(["shoulders", "knees"], Strings(await Ask(ai, "get_swaps", ("exercise", "plank"), ("goEasyOn", new[] { "knees" })), "easyOn"));
    }

    [Fact]
    public async Task A_saved_draft_has_its_swaps()
    {
        using var person = await SignIn("ai-swap-save");
        await using var ai = await Drafting(person);
        var draft = await Swapped(ai, EverythingAsked, ("squats", "hack squats", null));
        var saved = await Ask(ai, "save_plan", ("draft", draft.GetProperty("draft").GetString()));
        Assert.Equal("saved", Date(saved, "state"));
        var plan = Assert.Single((await Ask(ai, "get_plan")).GetProperty("plans").EnumerateArray());
        Assert.Equal(
            Exercises(draft).Select(workout => workout.Replace(""","insteadOf":"Barbell Squat"}""", "}", StringComparison.Ordinal)),
            Exercises(plan));
    }

    [Fact]
    public async Task What_fits_instead_is_what_Swap_in_the_app_offers()
    {
        using var person = await SignIn("ai-swap-fits");
        await MakePlan(person);
        await using var ai = await Drafting(person);
        var fits = await Ask(ai, "get_swaps", ("exercise", "Barbell Squat"));
        Assert.Equal("Upper / Lower", fits.GetProperty("plan").GetString());
        Assert.Equal(["Lower A"], Strings(fits, "in"));
        Assert.Contains("call prepare_swap", fits.GetProperty("toSwap").GetString());

        var app = (await person.GetFromJsonAsync<JsonElement>("/api/exercises/barbell-squat/swaps")).GetProperty("options").EnumerateArray().ToList();
        foreach (var (list, why) in new[] { ("sameMovement", "movement"), ("sameMuscle", "muscle") })
        {
            Assert.Equal(
                app.Where(option => option.GetProperty("why").GetString() == why).Select(option => AiWorkouts.ExerciseName(option.GetProperty("id").GetString()!)),
                fits.GetProperty(list).EnumerateArray().Select(option => option.GetProperty("name").GetString()));
        }

        var hack = fits.GetProperty("sameMovement").EnumerateArray().Single(option => option.GetProperty("name").GetString() == "Hack Squat");
        Assert.Equal(["Lower B"], Strings(hack, "alreadyIn"));

        // What hurts now counts too.
        var sore = await Text(ai, "get_swaps", ("exercise", "Pullups"), ("goEasyOn", new[] { "elbows" }));
        Assert.Contains("Chin-Up", await Text(ai, "get_swaps", ("exercise", "Pullups")));
        Assert.DoesNotContain("Chin-Up", sore);
    }

    [Fact]
    public async Task What_fits_in_a_draft_looks_at_that_draft()
    {
        using var person = await SignIn("ai-swap-fits-draft");
        await MakePlan(person);
        await using var ai = await Drafting(person);
        var first = ("draft", (object?)(await Ask(ai, "draft_plan", EverythingAsked[..^1])).GetProperty("draft").GetString());
        var dumbbells = await Swapped(ai, [.. EverythingAsked[..^1], ("equipment", new[] { "dumbbells" })], ("Dumbbell Bench Press", "Dumbbell Flyes", null));
        var second = ("draft", (object?)dumbbells.GetProperty("draft").GetString());

        Assert.Contains("Leg Press", await Text(ai, "get_swaps", ("exercise", "Goblet Squat"), first));
        var fits = await Ask(ai, "get_swaps", ("exercise", "Goblet Squat"), second);
        Assert.DoesNotContain("Leg Press", fits.GetRawText());
        Assert.False(fits.TryGetProperty("plan", out _));
        Assert.Contains("call draft_plan again", fits.GetProperty("toSwap").GetString());
        Assert.NotEmpty(Strings(await Ask(ai, "get_swaps", ("exercise", "Dumbbell Flyes"), second), "in"));

        await using var other = await Drafting(person);
        Assert.StartsWith("That draft can't be used any more.", await Refused(other, "get_swaps", ("exercise", "Goblet Squat"), second));
        await Text(ai, "save_plan", second);
        Assert.StartsWith("That draft was saved.", await Refused(ai, "get_swaps", ("exercise", "Goblet Squat"), second));
    }

    private static async Task<JsonElement> Swapped(McpClient ai, (string Name, object? Value)[] asks, params (string From, string To, string? Workout)[] swaps) =>
        await Ask(ai, "draft_plan", Swapping(asks, swaps));

    private static (string Name, object? Value)[] Swapping((string Name, object? Value)[] asks, params (string From, string To, string? Workout)[] swaps) =>
        [.. asks, ("swaps", swaps.Select(swap => new { from = swap.From, to = swap.To, workout = swap.Workout }).ToArray())];

    private static JsonElement Row(JsonElement draft, string workout, string exercise) =>
        draft.GetProperty("workouts").EnumerateArray().Single(item => item.GetProperty("name").GetString() == workout)
            .GetProperty("exercises").EnumerateArray().Single(item => item.GetProperty("name").GetString() == exercise);

    private static async Task PlanWithSoreShoulders(HttpClient person)
    {
        var saved = await person.PutAsJsonAsync("/api/plan", new { goal = "muscle", weekdays = new[] { 0, 2, 4 }, minutes = 60, experience = "some", equipment = new[] { "gym" }, goEasy = new[] { "shoulders" }, timeZone = "UTC" });
        Assert.True(saved.IsSuccessStatusCode, await saved.Content.ReadAsStringAsync());
    }
}
