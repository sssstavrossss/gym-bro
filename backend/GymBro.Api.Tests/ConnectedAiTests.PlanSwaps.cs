using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;
using GymBro.Api.Ai;
using GymBro.Api.Data;
using GymBro.Api.Training;
using Microsoft.EntityFrameworkCore;
using ModelContextProtocol.Client;

namespace GymBro.Api.Tests;

/// <summary>Swapping an exercise in the plan that runs now, by talking (README → Connected AIs).</summary>
public sealed partial class ConnectedAiTests
{
    [Fact]
    public async Task A_swap_in_the_plan_is_saved_from_its_next_day_and_undo_puts_it_back()
    {
        var user = TestData.NewUser("ai-change");
        using var person = await SignInAs(user);
        await MakePlan(person);
        await using var ai = await Drafting(person);
        factory.Clock.UtcNow = Now.AddMinutes(5);
        var before = await Standing(user);
        var plan = await PlanNow(ai);

        var change = await Ask(ai, "prepare_swap", Swaps(("Barbell Squat", "leg press", "Lower A"), ("Pullups", "chin-ups", null)));
        var id = ("change", (object?)Date(change, "change"));
        Assert.Equal(before, await Standing(user));
        Assert.Equal("draft", Date(change, "state"));
        Assert.Equal("Upper / Lower", Date(change, "plan"));
        Assert.Equal("Same sets, reps and rest. What you've logged stays.", Date(change, "onceSaved"));
        Assert.False(change.TryGetProperty("worthKnowing", out _));
        Assert.Contains(Swapped(change), item => item is ("Lower A", "2026-12-31", "Leg Press", "Barbell Squat"));
        Assert.All(Swapped(change), item => Assert.Contains(item.InsteadOf, new[] { "Barbell Squat", "Pullups" }));

        var asIs = await Ask(ai, "check_swap", id);
        Assert.Equal("draft", Date(asIs, "state"));
        Assert.Equal([Date(change, "onceSaved")], Strings(asIs, "says"));
        Assert.Equal(change.GetProperty("workouts").EnumerateArray().Select(workout => Date(workout, "firstOn")), Strings(asIs, "firstOn"));

        var saved = await Ask(ai, "save_swap", id);
        Assert.Equal("saved", Date(saved, "state"));
        Assert.True(saved.GetProperty("canUndo").GetBoolean());
        Assert.StartsWith("In your plan. You can undo it until you do ", Assert.Single(Strings(saved, "says")));
        Assert.Equal(Strings(asIs, "firstOn"), Strings(saved, "firstOn"));
        var after = await PlanNow(ai);
        Assert.Equal(
            Exercises(plan).Select(workout => workout.StartsWith("Lower A", StringComparison.Ordinal)
                ? workout.Replace("\"Barbell Squat\"", "\"Leg Press\"", StringComparison.Ordinal)
                : workout.Replace("\"Pullups\"", "\"Chin-Up\"", StringComparison.Ordinal)),
            Exercises(after));

        // A second tap, or an answer that got lost, changes nothing more.
        var standing = await Standing(user);
        Assert.Equal(saved.GetRawText(), (await Ask(ai, "save_swap", id)).GetRawText());
        Assert.Equal(saved.GetRawText(), (await Ask(ai, "check_swap", id)).GetRawText());
        Assert.Equal(standing, await Standing(user));

        Assert.Equal(asIs.GetRawText(), (await Ask(ai, "undo_swap", id)).GetRawText());
        Assert.Equal(Exercises(plan), Exercises(await PlanNow(ai)));
        standing = await Standing(user);
        Assert.Equal(asIs.GetRawText(), (await Ask(ai, "undo_swap", id)).GetRawText());
        Assert.Equal(standing, await Standing(user));

        Assert.Equal("saved", Date(await Ask(ai, "save_swap", id), "state"));
        Assert.Equal(Exercises(after), Exercises(await PlanNow(ai)));
        var connection = (await Listed(person)).Single().GetProperty("id").GetGuid();
        Assert.Equal(
            ["prepare_swap", "save_swap", "save_swap", "undo_swap"],
            (await Calls(person, connection)).Select(call => Date(call, "tool")).Where(tool => tool!.EndsWith("_swap", StringComparison.Ordinal)).Order());
    }

    [Fact]
    public async Task The_plans_history_says_which_workout_a_swap_changed()
    {
        var user = TestData.NewUser("ai-change-history");
        using var person = await SignInAs(user);
        var plan = await MakePlan(person);
        await using var ai = await Drafting(person);
        factory.Clock.UtcNow = Now.AddMinutes(5);
        var one = await Change(ai, ("Barbell Squat", "leg press", "Lower A"));
        await Text(ai, "save_swap", one);
        await Text(ai, "undo_swap", one);
        await Text(ai, "save_swap", await Change(ai, ("Barbell Squat", "leg press", "Lower A"), ("Hack Squat", "Barbell Squat", "Lower B")));
        var lower = plan.GetProperty("workouts")[1].GetProperty("id").GetGuid();
        await Db(async db => Assert.Equal(
            [(PlanVersionReasons.Workout, lower), (PlanVersionReasons.Undo, lower), (PlanVersionReasons.Workout, (Guid?)null)],
            (await db.TrainingPlanVersions.Where(row => row.UserId == user && row.CreatedAt > Now).OrderBy(row => row.Number).ToListAsync()).Select(row => (row.Reason, row.WorkoutId))));
    }

    [Fact]
    public async Task A_change_keeps_to_the_plan_it_was_made_for()
    {
        var user = TestData.NewUser("ai-change-moved");
        using var person = await SignInAs(user);
        await MakePlan(person);
        await using var ai = await Drafting(person);
        factory.Clock.UtcNow = Now.AddMinutes(5);
        var older = await Change(ai, ("Barbell Squat", "leg press", "Lower A"));
        var newest = await Change(ai, ("Barbell Squat", "leg press", "Lower A"), ("Romanian Deadlift", "Good Morning", null));
        var standing = await Standing(user);
        Assert.Equal("older", Date(await Ask(ai, "save_swap", older), "state"));
        Assert.Equal(standing, await Standing(user));

        await SwapInTheApp(person, "Lower A", "leg-extensions", "leg-press");
        standing = await Standing(user);
        var refused = await Ask(ai, "save_swap", newest);
        Assert.Equal("changed", Date(refused, "state"));
        Assert.Equal(["Your plan changed in Gym Bro after this, so it can't be saved."], Strings(refused, "says"));
        Assert.Equal(standing, await Standing(user));

        newest = await Change(ai, ("Barbell Squat", "Hack Squat", "Lower A"));
        Assert.Equal("saved", Date(await Ask(ai, "save_swap", newest), "state"));

        await SwapInTheApp(person, "Lower B", "hack-squat", "barbell-squat");
        standing = await Standing(user);
        var changed = await Ask(ai, "undo_swap", newest);
        Assert.False(changed.GetProperty("canUndo").GetBoolean());
        Assert.Equal(["It was saved, and your plan changed again after it."], Strings(changed, "says"));
        Assert.Equal(standing, await Standing(user));

        Assert.True((await person.DeleteAsync("/api/plan")).IsSuccessStatusCode);
        Assert.Equal(["It was saved, and that plan has ended since."], Strings(await Ask(ai, "check_swap", newest), "says"));
    }

    [Fact]
    public async Task A_swap_stays_once_its_workout_is_done()
    {
        var user = TestData.NewUser("ai-change-done");
        using var person = await SignInAs(user);
        var plan = await MakePlan(person);
        await using var ai = await Drafting(person);
        factory.Clock.UtcNow = Now.AddMinutes(5);
        var id = await Change(ai, ("Barbell Squat", "leg press", "Lower A"));
        await Text(ai, "save_swap", id);

        // Another workout, or this one skipped, doesn't use what came in.
        await DoFrom(plan, person, 0, 29);
        await DoFrom(plan, person, 1, 29, "skipped");
        Assert.True((await Ask(ai, "check_swap", id)).GetProperty("canUndo").GetBoolean());

        await DoFrom(plan, person, 5, 29);
        var standing = await Standing(user);
        var undone = await Ask(ai, "undo_swap", id);
        Assert.Equal("saved", Date(undone, "state"));
        Assert.False(undone.GetProperty("canUndo").GetBoolean());
        Assert.Equal(["It's in your plan. You've done that workout since, so Undo is gone."], Strings(undone, "says"));
        Assert.Equal(standing, await Standing(user));
    }

    /// <summary>What stood in for a stuck lift would be in the plan for good, with nothing left to put the lift back.</summary>
    [Fact]
    public async Task A_swap_stays_once_the_weeks_of_the_stand_in_it_replaced_are_over()
    {
        var user = TestData.NewUser("ai-change-stand-in");
        using var person = await SignInAs(user);
        await MakePlan(person);
        await Save(Weeks(user, 20, ago => [(Bench, Stuck(ago))]));
        await using var ai = await Drafting(person);
        var tried = await person.PutAsJsonAsync($"/api/plan/tries/{Bench}", new { answer = "swap" });
        Assert.True(tried.IsSuccessStatusCode, await tried.Content.ReadAsStringAsync());
        var standIn = Date((await Ask(ai, "get_strength", ("exercise", "bench press"))), "swappedFor")!;
        var until = default(DateOnly);
        await Db(async db => until = (await db.LiftTries.SingleAsync(row => row.UserId == user)).Until);

        factory.Clock.UtcNow = Now.AddDays(until.DayNumber - Dec(29).DayNumber - 1);
        var id = await Change(ai, (standIn, "Dips - Chest Version", null));
        Assert.True((await Ask(ai, "save_swap", id)).GetProperty("canUndo").GetBoolean());

        factory.Clock.UtcNow = factory.Clock.UtcNow.AddDays(1);
        var undone = await Ask(ai, "undo_swap", id);
        Assert.False(undone.GetProperty("canUndo").GetBoolean());
        Assert.Equal(["It's in your plan. What it replaced was only in for a few weeks, so Undo is gone."], Strings(undone, "says"));
        Assert.DoesNotContain(standIn, string.Join(" ", Exercises(await PlanNow(ai))));
    }

    /// <summary>Whichever tool looks at the plan first that day, it's the plan Train would show.</summary>
    [Theory]
    [InlineData("get_plan")]
    [InlineData("get_swaps")]
    [InlineData("draft_plan")]
    public async Task A_stuck_lift_is_back_in_the_plan_the_day_its_stand_ins_weeks_are_over(string tool)
    {
        var user = TestData.NewUser("ai-lift-back");
        using var person = await SignInAs(user);
        await MakePlan(person);
        await Save(Weeks(user, 20, ago => [(Bench, Stuck(ago))]));
        await using var ai = await Drafting(person);
        var tried = await person.PutAsJsonAsync($"/api/plan/tries/{Bench}", new { answer = "swap" });
        Assert.True(tried.IsSuccessStatusCode, await tried.Content.ReadAsStringAsync());
        var standIn = Date((await Ask(ai, "get_strength", ("exercise", "bench press"))), "swappedFor")!;
        await Db(async db =>
        {
            var until = (await db.LiftTries.SingleAsync(row => row.UserId == user)).Until;
            factory.Clock.UtcNow = Now.AddDays(until.DayNumber - Dec(29).DayNumber);
        });

        if (tool == "get_plan")
        {
            var plan = string.Join(" ", Exercises(await PlanNow(ai)));
            Assert.DoesNotContain(standIn, plan);
            Assert.Contains("Barbell Bench Press", plan);
        }
        else if (tool == "get_swaps")
        {
            Assert.NotEmpty(Strings(await Ask(ai, "get_swaps", ("exercise", "Barbell Bench Press - Medium Grip")), "in"));
        }
        else
        {
            // Opening Train puts the lift back too. That isn't a change that makes the draft out of date.
            var id = await Draft(ai, ShorterWithMoreBack);
            Assert.True((await person.GetAsync("/api/plan")).IsSuccessStatusCode);
            Assert.Equal("saved", Date(await Ask(ai, "save_plan", id), "state"));
        }
    }

    [Fact]
    public async Task What_was_in_for_good_can_come_back_whatever_was_tried_with_it_later()
    {
        var user = TestData.NewUser("ai-change-for-good");
        using var person = await SignInAs(user);
        await MakePlan(person);
        await using var ai = await Drafting(person);
        var before = Exercises(await PlanNow(ai));
        var id = await Change(ai, ("Barbell Squat", "leg press", "Lower A"));
        await Text(ai, "save_swap", id);

        factory.Clock.UtcNow = Now.AddMinutes(5);
        await Db(async db =>
        {
            db.LiftTries.Add(new LiftTry
            {
                Id = Guid.NewGuid(),
                UserId = user,
                ExerciseId = Bench,
                PlanId = (await db.TrainingPlans.SingleAsync(row => row.UserId == user)).Id,
                Kind = TryKinds.Swap,
                SwapTo = "barbell-squat",
                Changes = TryChanges.None.Serialize(),
                State = TryStates.Back,
                CreatedAt = Now.AddMinutes(1),
                UpdatedAt = Now.AddMinutes(2),
            });
            await db.SaveChangesAsync();
        });

        var undone = await Ask(ai, "undo_swap", id);
        Assert.Equal("draft", Date(undone, "state"));
        Assert.Equal(before, Exercises(await PlanNow(ai)));
    }

    [Fact]
    public async Task Taking_back_an_older_change_says_it_worked()
    {
        using var person = await SignIn("ai-change-older");
        await MakePlan(person);
        await using var ai = await Drafting(person);
        factory.Clock.UtcNow = Now.AddMinutes(5);
        var plan = await PlanNow(ai);
        var older = await Change(ai, ("Barbell Squat", "leg press", "Lower A"));
        await Text(ai, "save_swap", older);
        await Change(ai, ("Romanian Deadlift", "Good Morning", null));

        var undone = await Ask(ai, "undo_swap", older);
        Assert.Equal("older", Date(undone, "state"));
        Assert.Equal(["It's taken back. There's a newer one, so this one can't be saved again."], Strings(undone, "says"));
        Assert.Equal(Exercises(plan), Exercises(await PlanNow(ai)));
    }

    [Fact]
    public async Task An_exercise_in_two_workouts_of_the_plan_is_swapped_in_both_unless_one_is_named()
    {
        using var person = await SignIn("ai-change-both");
        await MakePlan(person);
        await SwapInTheApp(person, "Lower B", "hack-squat", "barbell-squat");
        await using var ai = await Drafting(person);

        var one = await Ask(ai, "prepare_swap", Swaps(("Barbell Squat", "leg press", "Lower B")));
        Assert.Equal([("Lower B", "2027-01-04", "Leg Press", "Barbell Squat")], Swapped(one));
        var both = await Ask(ai, "prepare_swap", Swaps(("Barbell Squat", "leg press", null)));
        Assert.Equal([("Lower A", "2026-12-31", "Leg Press", "Barbell Squat"), ("Lower B", "2027-01-04", "Leg Press", "Barbell Squat")], Swapped(both));
        var saved = await Ask(ai, "save_swap", ("change", Date(both, "change")));
        Assert.Equal(["In your plan. You can undo it until you do one of these workouts."], Strings(saved, "says"));
        Assert.Equal(["2026-12-31", "2027-01-04"], Strings(saved, "firstOn"));
        // One done is enough: what was logged stays next to the plan it was done in.
        await DoFrom((await person.GetFromJsonAsync<JsonElement>("/api/plan")).GetProperty("plans")[0], person, 3, 29);
        var stays = await Ask(ai, "check_swap", ("change", Date(both, "change")));
        Assert.False(stays.GetProperty("canUndo").GetBoolean());
        Assert.Equal(["It's in your plan. You've done one of these workouts since, so Undo is gone."], Strings(stays, "says"));
    }

    [Fact]
    public async Task What_Gym_Bro_changes_besides_the_swap_is_said()
    {
        using var person = await SignIn("ai-change-grow");
        await MakePlan(person, priorities: ["muscle:back"]);
        await using var ai = await Drafting(person);
        var change = await Ask(ai, "prepare_swap", Swaps(("Pullups", "Hammer Curls", null)));
        Assert.Equal("Same reps and rest. The sets are worked out again for what should grow first. What you've logged stays.", Date(change, "onceSaved"));
        Assert.Equal(["For what should grow first, Gym Bro also changes Seated Cable Rows."], Strings(change, "worthKnowing"));

        await Text(ai, "save_swap", ("change", Date(change, "change")));
        var upper = (await PlanNow(ai)).GetProperty("workouts").EnumerateArray().Single(workout => Date(workout, "name") == "Upper B");
        var swapped = change.GetProperty("workouts")[0].GetProperty("swapped")[0].GetRawText();
        Assert.Contains(swapped.Replace(""","insteadOf":"Pullups"}""", "}", StringComparison.Ordinal), upper.GetProperty("exercises").GetRawText());
    }

    [Theory]
    // Only the sets of the block's later weeks change, of this one and of another.
    [InlineData("muscle", "group:arms", "Triceps Pushdown", "Lying Triceps Press", "Same reps and rest. The sets are worked out again for what should grow first.", "Seated Dumbbell Palms-Up Wrist Curl")]
    // The rest it gives up for what should grow is no rest of its own.
    [InlineData("muscle", "muscle:glutes", "Hack Squat", "Bodyweight Squat", "Same sets and reps. The rest is worked out again for what should grow first.", null)]
    [InlineData("muscle", "muscle:glutes", "Hack Squat", "Kettlebell Swing", "Same reps. The sets and rest are worked out again for what should grow first.", null)]
    [InlineData("fitness", null, "Dead Bug", "Plank", "Same sets and rest. Plank takes a target of its own.", null)]
    // A carry goes as far as it goes.
    [InlineData("muscle", null, "Hack Squat", "Farmer's Walk", "Same sets and rest. Farmer's Walk has no target.", null)]
    [InlineData("muscle", "muscle:glutes", "Hack Squat", "Farmer's Walk", "Farmer's Walk has no target, and takes a rest of its own. The sets are worked out again for what should grow first.", null)]
    public async Task What_a_swap_keeps_and_changes_is_said_as_it_is(string goal, string? first, string from, string to, string onceSaved, string? besides)
    {
        using var person = await SignIn("ai-change-keeps");
        await MakePlan(person, goal, priorities: first is null ? [] : [first]);
        await using var ai = await Drafting(person);
        var change = await Ask(ai, "prepare_swap", Swaps((from, to, null)));
        Assert.Equal($"{onceSaved} What you've logged stays.", Date(change, "onceSaved"));
        if (besides is not null)
        {
            Assert.Equal([$"For what should grow first, Gym Bro also changes {besides}."], Strings(change, "worthKnowing"));
        }
    }

    [Fact]
    public async Task Swaps_of_two_kinds_say_the_targets_of_both()
    {
        using var person = await SignIn("ai-change-kinds");
        await MakePlan(person, "fitness");
        await using var ai = await Drafting(person);
        var change = await Ask(ai, "prepare_swap", Swaps(("Barbell Squat", "leg press", "Lower A"), ("Plank", "Side Bridge", null)));
        Assert.Equal("Same sets, reps, time and rest. What you've logged stays.", Date(change, "onceSaved"));
    }

    [Fact]
    public async Task What_hurts_is_said_and_the_swap_can_still_be_saved()
    {
        using var person = await SignIn("ai-change-care");
        var (id, key) = await Connect(person);
        await PlanWithSoreShoulders(person);
        await Allow(person, id, "training", "plans");
        await using var ai = await Open(key);
        const string shoulders = "Standing Military Press works your shoulders hard, and you asked to go easy on them.";
        var press = Swaps(("squats", "overhead press", null));

        var hidden = await Ask(ai, "prepare_swap", press);
        Assert.False(hidden.TryGetProperty("worthKnowing", out _));
        Assert.Equal(["what to go easy on"], Strings(hidden, "leftOut"));
        // What they say in the chat isn't a secret.
        Assert.Equal([shoulders], Strings(await Ask(ai, "prepare_swap", [.. press, ("goEasyOn", new[] { "shoulders" })]), "worthKnowing"));

        await Allow(person, id, "training", "plans", "notes");
        var change = await Ask(ai, "prepare_swap", press);
        Assert.Equal([shoulders], Strings(change, "worthKnowing"));
        Assert.Equal("saved", Date(await Ask(ai, "save_swap", ("change", Date(change, "change"))), "state"));
    }

    [Theory]
    [InlineData("leg press", "hack squat", null, "It has no Leg Press, so there was nothing to swap. Upper / Lower has ")]
    [InlineData("Barbell Squat", "unicorns", null, "Gym Bro has no exercise called \"unicorns\". These fit instead of Barbell Squat: ")]
    [InlineData("Barbell Squat", "leg press", "Leg day", "There's no workout called \"Leg day\" in it. It has Upper A, Lower A, Upper B and Lower B.")]
    [InlineData("", "leg press", null, "Each swap needs the name of the exercise to take out in `from`, and of the one to put in in `to`.")]
    public async Task A_change_that_isnt_clear_is_asked_about(string from, string to, string? workout, string why)
    {
        using var person = await SignIn("ai-change-ask");
        await MakePlan(person);
        await using var ai = await Drafting(person);
        Assert.StartsWith(why, await Refused(ai, "prepare_swap", Swaps((from, to, workout))));
    }

    [Fact]
    public async Task A_change_needs_swaps_and_a_plan()
    {
        using var person = await SignIn("ai-change-none");
        await using var ai = await Drafting(person);
        Assert.StartsWith("No Gym or Hybrid plan is running", await Refused(ai, "prepare_swap", Swaps(("squats", "leg press", null))));
        Assert.Equal("No Gym or Hybrid plan is running, so there's nothing to swap an exercise in.", Date(await Ask(ai, "get_swaps", ("exercise", "Barbell Squat")), "toSwap"));
        await MakePlan(person);
        Assert.StartsWith("Say what to swap for what in `swaps`.", await Refused(ai, "prepare_swap", Swaps()));
        Assert.StartsWith("Those swaps cancel each other out", await Refused(ai, "prepare_swap", Swaps(("Barbell Squat", "leg press", "Lower A"), ("leg press", "Barbell Squat", "Lower A"))));
    }

    [Fact]
    public async Task One_change_is_for_one_plan()
    {
        var user = TestData.NewUser("ai-change-two");
        using var person = await SignInAs(user);
        await MakePlan(person);
        await using var ai = await Drafting(person);
        factory.Clock.UtcNow = Now.AddMinutes(5);
        await Text(ai, "save_plan", await Draft(ai, [.. EverythingAsked.Select(ask => ask.Name == "goal" ? ("goal", (object?)"hyrox") : ask)]));

        var squat = await Ask(ai, "prepare_swap", Swaps(("Barbell Squat", "leg press", null)));
        Assert.Equal("Upper / Lower", Date(squat, "plan"));
        Assert.Equal(["Hyrox has Barbell Squat too, and this doesn't change it there."], Strings(squat, "worthKnowing"));
        var named = await Ask(ai, "prepare_swap", Swaps(("Barbell Squat", "leg press", "Strength A")));
        Assert.Equal("Hyrox", Date(named, "plan"));
        Assert.Equal(["Strength A"], Swapped(named).Select(item => item.Workout));
        // Plank is in one of them only.
        Assert.Equal("Hyrox", Date(await Ask(ai, "prepare_swap", Swaps(("Barbell Squat", "leg press", null), ("Plank", "dead bug", null))), "plan"));
        Assert.StartsWith(
            "These swaps are in more than one plan: Upper / Lower and Hyrox. Prepare the swaps of one plan, and those of the next once these are saved.",
            await Refused(ai, "prepare_swap", Swaps(("Hack Squat", "leg press", null), ("Plank", "dead bug", null))));
        // What the first swap brings in isn't what the other plan has.
        var chain = await Ask(ai, "prepare_swap", Swaps(("Hack Squat", "Plank", null), ("plank", "Leg Press", null)));
        Assert.Equal("Upper / Lower", Date(chain, "plan"));
        Assert.Equal([("Leg Press", "Hack Squat")], Swapped(chain).Select(item => (item.Name, item.InsteadOf)));
    }

    [Fact]
    public async Task Only_the_connection_that_prepared_a_change_can_save_it()
    {
        using var person = await SignIn("ai-change-other");
        await MakePlan(person);
        await using var ai = await Drafting(person);
        var id = await Change(ai, ("Barbell Squat", "leg press", "Lower A"));
        await using var other = await Drafting(person);
        foreach (var tool in new[] { "check_swap", "save_swap", "undo_swap" })
        {
            var unknown = await Ask(other, tool, id);
            Assert.Equal("changed", Date(unknown, "state"));
            Assert.Equal(["This change isn't kept any more. If you saved it, look for it in Gym Bro."], Strings(unknown, "says"));
        }

        var (connection, key) = await Connect(person);
        await Allow(person, connection, "training");
        await using var reads = await Open(key);
        Assert.StartsWith("The person has not let this connection prepare plans.", await Refused(reads, "prepare_swap", Swaps(("Barbell Squat", "leg press", "Lower A"))));
        Assert.Contains("swap it in Gym Bro", Date(await Ask(reads, "get_swaps", ("exercise", "Barbell Squat")), "toSwap"));
        Assert.Contains("prepare_swap", Date(await Ask(ai, "get_swaps", ("exercise", "Barbell Squat")), "toSwap"));
    }

    [Fact]
    public async Task Old_changes_are_dropped_and_a_reset_drops_them_all()
    {
        var user = TestData.NewUser("ai-change-kept");
        using var person = await SignInAs(user);
        await MakePlan(person);
        await using var ai = await Drafting(person);
        var saved = await Change(ai, ("Barbell Squat", "leg press", "Lower A"));
        await Text(ai, "save_swap", saved);
        await Db(async db =>
        {
            var row = await db.AiPlanSwaps.AsNoTracking().SingleAsync(change => change.UserId == user);
            db.AiPlanSwaps.AddRange(Enumerable.Range(0, AiLimits.DraftsKept + 5).Select(_ => new AiPlanSwap
            {
                Id = Guid.NewGuid(), ConnectionId = row.ConnectionId, UserId = user, PlanId = row.PlanId, Asks = row.Asks, Mark = row.Mark,
            }));
            await db.SaveChangesAsync();
        });
        await Change(ai, ("Romanian Deadlift", "Good Morning", null));
        await Db(async db => Assert.Equal(AiLimits.DraftsKept + 1, await db.AiPlanSwaps.CountAsync(change => change.UserId == user)));
        Assert.Equal("saved", Date(await Ask(ai, "check_swap", saved), "state"));

        Assert.Equal(HttpStatusCode.OK, (await person.PostAsync("/api/reset/training", null)).StatusCode);
        await Db(async db => Assert.False(await db.AiPlanSwaps.AnyAsync(change => change.UserId == user)));
        Assert.Equal(["This change isn't kept any more. If you saved it, look for it in Gym Bro."], Strings(await Ask(ai, "save_swap", saved), "says"));
    }

    /// <summary>A plan the person brought in can have heavy sets of an exercise and lighter ones after, and two workouts called the same.</summary>
    [Fact]
    public async Task An_imported_plan_with_an_exercise_or_a_name_twice_can_be_swapped_in_too()
    {
        var user = TestData.NewUser("ai-change-imported");
        using var person = await SignInAs(user);
        static object Row(string exerciseId, int sets, int reps) => new { written = exerciseId, exerciseId, sets, repMin = reps, repMax = reps };
        var workouts = new[]
        {
            new { name = "Push", exercises = new[] { Row("barbell-bench-press-medium-grip", 1, 5), Row("barbell-bench-press-medium-grip", 3, 8), Row("side-lateral-raise", 3, 12) } },
            new { name = "Legs", exercises = new[] { Row("barbell-squat", 3, 8), Row("lying-leg-curls", 3, 12) } },
            new { name = "Legs", exercises = new[] { Row("barbell-squat", 5, 5), Row("leg-extensions", 3, 12) } },
        };
        var imported = await person.PostAsJsonAsync("/api/plans/imported", new { draft = new { kind = "gym", name = "Mine", weekdays = new[] { 0, 2, 4 }, workouts }, source = "text" });
        Assert.True(imported.IsSuccessStatusCode, await imported.Content.ReadAsStringAsync());
        var id = (await imported.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();
        var started = await person.PostAsJsonAsync($"/api/plans/imported/{id}/start", new { weekdays = new[] { 0, 2, 4 } });
        Assert.True(started.IsSuccessStatusCode, await started.Content.ReadAsStringAsync());
        await using var ai = await Drafting(person);
        var plan = await PlanNow(ai);

        Assert.StartsWith("Push has Barbell Bench Press - Medium Grip more than once, so they pick which one in Gym Bro. Mine has ", await Refused(ai, "prepare_swap", Swaps(("Bench Press", "Dumbbell Bench Press", null))));

        var change = await Ask(ai, "prepare_swap", Swaps(("Side Lateral Raise", "Reverse Flyes", null), ("Barbell Squat", "Leg Press", "Legs")));
        Assert.Equal([("Push", "Reverse Flyes"), ("Legs", "Leg Press"), ("Legs", "Leg Press")], Swapped(change).Select(item => (item.Workout, item.Name)));
        Assert.False(change.TryGetProperty("worthKnowing", out _));
        Assert.Equal("saved", Date(await Ask(ai, "save_swap", ("change", Date(change, "change"))), "state"));
        Assert.Equal(
            Exercises(plan).Select(workout => workout.Replace("\"Side Lateral Raise\"", "\"Reverse Flyes\"", StringComparison.Ordinal).Replace("\"Barbell Squat\"", "\"Leg Press\"", StringComparison.Ordinal)),
            Exercises(await PlanNow(ai)));
    }

    /// <summary>A block's review counts a swap only while what it took out is still out of the workout (#619).</summary>
    [Fact]
    public async Task An_exercise_put_in_again_after_a_blocks_swap_is_not_counted()
    {
        using var person = await SignInAs(TestData.NewUser("ai-swap-count"));
        await MakePlan(person);
        await using var ai = await Drafting(person);
        var plan = (await person.GetFromJsonAsync<JsonElement>("/api/plan")).GetProperty("plans")[0];
        var workouts = plan.GetProperty("workouts").EnumerateArray().ToList();
        for (var position = 0; position < PlanRules.BlockWeeks * workouts.Count; position++)
        {
            var planWorkoutId = workouts[position % workouts.Count].GetProperty("id").GetGuid();
            var skipped = await person.PutAsJsonAsync(
                $"/api/workouts/{Guid.NewGuid()}",
                new { date = "2026-12-29", timeZone = "UTC", status = "skipped", planWorkoutId, sequencePosition = position, sets = Array.Empty<object>() });
            Assert.True(skipped.IsSuccessStatusCode, await skipped.Content.ReadAsStringAsync());
        }

        var block = $"/api/plans/{plan.GetProperty("id").GetGuid()}/blocks/1";
        async Task<(string? State, int Count)> Answer(params object[] swap)
        {
            var answered = await person.PutAsJsonAsync($"{block}/swaps", new { swap });
            Assert.True(answered.IsSuccessStatusCode, await answered.Content.ReadAsStringAsync());
            var swaps = (await answered.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("swaps");
            return (Date(swaps, "state"), swaps.GetProperty("count").GetInt32());
        }

        var offer = (await person.GetFromJsonAsync<JsonElement>($"{block}/review")).GetProperty("swaps").GetProperty("items")[0];
        var (workoutId, from, to) = (offer.GetProperty("workoutId").GetGuid(), Date(offer, "from")!, Date(offer, "to")!);
        Assert.Equal(("swapped", 1), await Answer(new { workoutId, exerciseId = from }));

        var workout = workouts.Single(item => item.GetProperty("id").GetGuid() == workoutId);
        var other = workout.GetProperty("exercises").EnumerateArray().Select(item => Date(item, "exerciseId")!).First(exercise => exercise != from);
        static string Name(string exercise) => ExerciseCatalog.Current.Find(exercise)!.Name;
        var saved = await Ask(ai, "save_swap", await Change(ai, (Name(other), Name(from), Date(workout, "name"))));
        Assert.Equal("saved", Date(saved, "state"));

        var review = (await person.GetFromJsonAsync<JsonElement>($"{block}/review")).GetProperty("swaps");
        Assert.Equal(("swapped", 0), (Date(review, "state"), review.GetProperty("count").GetInt32()));
        Assert.Equal(("kept", 0), await Answer());
        var now = Exercises(await PlanNow(ai)).Single(line => line.StartsWith(Date(workout, "name")!, StringComparison.Ordinal));
        Assert.Contains($"\"{Name(from)}\"", now);
        Assert.Contains($"\"{Name(to)}\"", now);
    }

    /// <summary>What get_plan says about changing a plan in the app, and that the app then does it.</summary>
    [Fact]
    public async Task A_plan_says_how_to_change_it_and_what_that_loses()
    {
        using var person = await SignIn("ai-to-change");
        await MakePlan(person);
        await using var ai = await Drafting(person);
        const string MadeAgain = "Other days or another time make the workouts again, and the plan goes on in the week it's in.";
        Assert.EndsWith(MadeAgain, await ToChange(ai));

        await Text(ai, "save_swap", await Change(ai, ("Barbell Squat", "leg press", "Lower A")));
        Assert.EndsWith($"{MadeAgain} Swaps and other changes they made to Lower A are lost then, but not when only Priorities change.", await ToChange(ai));
        Assert.Contains("Leg Press", await LowerA());
        await MakePlan(person, priorities: ["muscle:chest"]);
        Assert.Contains("Leg Press", await LowerA());
        await MakePlan(person, priorities: ["muscle:chest"], days: [0, 1, 3, 5]);
        Assert.Contains("Barbell Squat", await LowerA());
        Assert.EndsWith(MadeAgain, await ToChange(ai));

        async Task<string> LowerA() => Exercises(await PlanNow(ai)).Single(workout => workout.StartsWith("Lower A", StringComparison.Ordinal));
    }

    [Theory]
    [InlineData("hyrox", "The time is in Your training, which opens from it. There's no setting for more of one muscle in this plan.", "Priorities")]
    [InlineData("custom", "With fewer days the last workouts go, and with more they get empty ones to fill. Another time in Your training doesn't shorten these workouts.", "again")]
    [InlineData("first-steps", "The workouts all stay, whatever the days. Another time in Your training doesn't shorten these workouts.", "again")]
    [InlineData("desk-reset", "It has the days, and how long each workout takes. A day they take off takes its workout along, and a day they add gets a new one. Another time leaves the exercises as they are in Desk reset.", "stops following")]
    [InlineData("start-running", "A workout given another time stops following the plan's weeks.", "exercises")]
    public async Task How_a_plan_changes_depends_on_where_it_came_from(string which, string says, string never)
    {
        using var person = await SignIn("ai-to-change-kinds");
        if (which is "hyrox")
        {
            await MakePlan(person, which);
        }
        else if (which is "custom")
        {
            await MakePlan(person, split: which);
        }
        else
        {
            var used = await person.PostAsJsonAsync($"/api/plans/library/{which}", new { weekdays = new[] { 0, 2, 4 } });
            Assert.True(used.IsSuccessStatusCode, await used.Content.ReadAsStringAsync());
        }

        await using var ai = await Open((await Connect(person)).Key);
        var how = await ToChange(ai);
        Assert.StartsWith("They change it in Gym Bro: this plan on Train, then Edit plan.", how);
        Assert.Contains(says, how);
        Assert.DoesNotContain(never, how);
    }

    /// <summary>Other days may give a plan more workouts or fewer, and it goes on with the rest. get_plan says which, and the app does it.</summary>
    [Theory]
    [InlineData("hyrox", null, 3, 4, 2, "With 2 days or fewer a week it loses", "Runs A, Runs B")]
    [InlineData("hyrox", null, 2, 1, 3, "With 3 days or more a week it also gets", "Runs A, Runs B")]
    [InlineData("muscle", "push_pull_legs", 3, 5, 6, "With 6 days or more a week it also gets", "Push B, Pull B, Legs B")]
    [InlineData("muscle", "push_pull_legs", 6, 7, 5, "With 5 days or fewer a week it loses", "Push B, Pull B, Legs B")]
    [InlineData("muscle", "full_body", 3, 7, 1, null, null)]
    [InlineData("muscle", "upper_lower", 4, 2, 7, null, null)]
    [InlineData("muscle", "ppl_upper_lower", 5, 3, 7, null, null)]
    public async Task A_plan_says_which_workouts_go_or_come_with_other_days(string goal, string? split, int days, int same, int other, string? says, string? which)
    {
        using var person = await SignIn("ai-to-change-days");
        var had = await Save(days);
        await using var ai = await Open((await Connect(person)).Key);
        var how = await ToChange(ai);
        Assert.Contains("the plan goes on in the week it's in.", how);
        if (says is null)
        {
            Assert.DoesNotContain(" a week it ", how);
        }
        else
        {
            Assert.EndsWith($"{says} {which}.", how);
        }

        Assert.Equal(had, await Save(same));
        var then = await Save(other);
        var changed = had.ExceptBy(then.Select(workout => workout.Id), workout => workout.Id).Concat(then.ExceptBy(had.Select(workout => workout.Id), workout => workout.Id));
        Assert.Equal(which ?? "", string.Join(", ", changed.Select(workout => workout.Name)));

        async Task<List<(Guid Id, string Name)>> Save(int count) =>
        [
            .. (await MakePlan(person, goal, days: [.. Enumerable.Range(0, count)], split: split)).GetProperty("workouts").EnumerateArray()
                .Select(workout => (workout.GetProperty("id").GetGuid(), workout.GetProperty("name").GetString()!)),
        ];
    }

    [Fact]
    public async Task A_workout_that_goes_with_fewer_days_is_called_what_they_call_it()
    {
        using var person = await SignIn("ai-to-change-named");
        var runs = (await MakePlan(person, "hyrox", days: [0, 2, 4], split: null)).GetProperty("workouts")[2];
        var named = await person.PutAsJsonAsync($"/api/plan/workouts/{runs.GetProperty("id").GetGuid()}", new { name = "Intervals", exercises = runs.GetProperty("exercises") });
        Assert.True(named.IsSuccessStatusCode, await named.Content.ReadAsStringAsync());
        await using var ai = await Open((await Connect(person)).Key);

        Assert.EndsWith("it loses Intervals, Runs B.", await ToChange(ai));
    }

    private static async Task<string> ToChange(McpClient ai) => Date(await PlanNow(ai), "toChangeIt")!;

    /// <summary>Swap in the app's workout page, which saves the workout whole.</summary>
    private static async Task SwapInTheApp(HttpClient person, string workout, string from, string to)
    {
        var plan = (await person.GetFromJsonAsync<JsonElement>("/api/plan")).GetProperty("plans")[0];
        var row = plan.GetProperty("workouts").EnumerateArray().Single(item => item.GetProperty("name").GetString() == workout);
        var exercises = JsonSerializer.Deserialize<JsonArray>(row.GetProperty("exercises"))!;
        exercises.Single(item => (string?)item!["exerciseId"] == from)!["exerciseId"] = to;
        var saved = await person.PutAsJsonAsync($"/api/plan/workouts/{row.GetProperty("id").GetGuid()}", new { exercises });
        Assert.True(saved.IsSuccessStatusCode, await saved.Content.ReadAsStringAsync());
    }

    private static (string Name, object? Value)[] Swaps(params (string From, string To, string? Workout)[] swaps) => Swapping([], swaps);

    private static async Task<(string Name, object? Value)> Change(McpClient ai, params (string From, string To, string? Workout)[] swaps) =>
        ("change", Date(await Ask(ai, "prepare_swap", Swaps(swaps)), "change"));

    private static List<(string? Workout, string? On, string? Name, string? InsteadOf)> Swapped(JsonElement change) =>
    [
        .. from workout in change.GetProperty("workouts").EnumerateArray()
           from exercise in workout.GetProperty("swapped").EnumerateArray()
           select (Date(workout, "name"), Date(workout, "firstOn"), Date(exercise, "name"), Date(exercise, "insteadOf")),
    ];

    /// <summary>The one plan that runs, as an AI sees it.</summary>
    private static async Task<JsonElement> PlanNow(McpClient ai) => Assert.Single((await Ask(ai, "get_plan")).GetProperty("plans").EnumerateArray());
}
