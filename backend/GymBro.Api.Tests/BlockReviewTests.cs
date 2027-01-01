using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using GymBro.Api.Training;

namespace GymBro.Api.Tests;

public sealed class BlockReviewRulesTests
{
    private static readonly TrainingNumbers Numbers = TrainingNumbers.Current;
    private static readonly ReviewSettings Settings = Numbers.Review;
    private static readonly DateOnly Monday = new(2026, 11, 2);
    private static readonly BlockShape FourDays = new(4, 6, true, false);
    private static readonly Guid Upper = Guid.NewGuid();
    private static readonly Guid Lower = Guid.NewGuid();

    // Mirrors weekRir in the app (lib/plan.ts).
    [Theory]
    [InlineData(1, 6, false, true, 3)]
    [InlineData(2, 6, false, true, 3)]
    [InlineData(3, 6, false, true, 2)]
    [InlineData(4, 6, false, true, 2)]
    [InlineData(5, 6, false, true, 1)]
    [InlineData(6, 6, false, true, 4)]
    [InlineData(1, 6, true, true, 4)]
    [InlineData(2, 6, true, true, 3)]
    [InlineData(6, 6, false, false, 1)]
    public void Reps_in_reserve_follow_the_app(int week, int blockWeeks, bool easing, bool lighterWeek, int rir) =>
        Assert.Equal(rir, BlockReview.WeekRir(week, blockWeeks, easing, lighterWeek));

    /// <summary>A block of Upper / Lower four days a week from <see cref="Monday"/>, places from <paramref name="first"/>.</summary>
    private static List<ReviewSession> Block(int block, int weeks, int first = 0, Func<int, string>? status = null, int perWeek = 4)
    {
        var sessions = new List<ReviewSession>();
        for (var place = 0; place < weeks * perWeek; place++)
        {
            var week = place / perWeek + 1;
            var day = Monday.AddDays((block - 1) * 42 + (week - 1) * 7 + place % perWeek);
            sessions.Add(new ReviewSession(Guid.NewGuid(), day, status?.Invoke(place) ?? WorkoutStatuses.Done, first + place, block, week, 1, place % 2 == 0 ? Upper : Lower));
        }

        return sessions;
    }

    [Fact]
    public void A_block_is_over_once_every_place_is_used_or_the_next_began()
    {
        var running = Block(1, 6).Take(23).ToList();
        var facts = BlockReview.Facts(1, running, FourDays, [], false, Monday.AddDays(60), Numbers)!;
        Assert.False(facts.Over);
        Assert.Equal(24, facts.Planned);
        Assert.Equal(6, facts.LighterWeek);
        Assert.Equal(5, facts.LastWorking);

        var all = Block(1, 6);
        Assert.True(BlockReview.Facts(1, all, FourDays, [], false, Monday.AddDays(60), Numbers)!.Over);
        var withSkip = Block(1, 6, status: place => place == 3 ? WorkoutStatuses.Skipped : WorkoutStatuses.Done);
        var skipped = BlockReview.Facts(1, withSkip, FourDays, [], false, Monday.AddDays(60), Numbers)!;
        Assert.True(skipped.Over);
        Assert.Equal((23, 1), (skipped.Done, skipped.Skipped));
        // It runs to the end of its last week (Sunday 13 Dec), not into the next block.
        Assert.Equal(new DateOnly(2026, 12, 13), skipped.To);
        Assert.Null(BlockReview.Facts(2, all, FourDays, [], false, Monday.AddDays(60), Numbers));
    }

    [Fact]
    public void Go_lighter_makes_that_week_the_last_and_an_ended_plan_cuts_the_block_short()
    {
        // Go lighter at place 12 (week 4): week 4 is the lighter week, and the block ends there.
        var sessions = Block(1, 4);
        var facts = BlockReview.Facts(1, sessions, FourDays, [12], false, Monday.AddDays(60), Numbers)!;
        Assert.Equal((4, 4, 3, 16), (facts.Weeks, facts.LighterWeek!.Value, facts.LastWorking, facts.Planned));
        Assert.True(facts.Over);

        // Ended in week 3 of 6: over, judged on the working weeks reached.
        var ended = BlockReview.Facts(1, Block(1, 3), FourDays, [], true, Monday.AddDays(60), Numbers)!;
        Assert.True(ended.Over);
        Assert.Equal((24, 3), (ended.Planned, ended.LastWorking));

        // With the lighter week off, all six weeks work.
        var allWork = BlockReview.Facts(1, Block(1, 6), FourDays with { LighterWeek = false }, [], false, Monday.AddDays(60), Numbers)!;
        Assert.Null(allWork.LighterWeek);
        Assert.Equal(6, allWork.LastWorking);
    }

    private static BlockFacts Facts(int done, int planned = 24) => new(1, 6, 6, 5, planned, done, planned - done, Monday, Monday.AddDays(41), true);

    [Theory]
    // Half or more of the main lifts up, at most one down: it worked.
    [InlineData(23, 5, 4, 1, 0, false, ReviewVerdicts.Worked)]
    [InlineData(23, 5, 3, 0, 2, false, ReviewVerdicts.Mixed)]
    [InlineData(23, 5, 2, 2, 1, false, ReviewVerdicts.Mixed)]
    // On a cut, holding counts as up.
    [InlineData(23, 5, 1, 4, 0, true, ReviewVerdicts.Worked)]
    [InlineData(23, 5, 1, 4, 0, false, ReviewVerdicts.Mixed)]
    // None up: it didn't move.
    [InlineData(23, 5, 0, 3, 2, false, ReviewVerdicts.Flat)]
    // Under half the workouts done, or no lift to judge: too little to tell.
    [InlineData(11, 5, 5, 0, 0, false, ReviewVerdicts.Little)]
    [InlineData(12, 5, 5, 0, 0, false, ReviewVerdicts.Worked)]
    [InlineData(23, 0, 0, 0, 0, false, ReviewVerdicts.Little)]
    public void The_verdict_follows_its_rules(int done, int judged, int ups, int held, int downs, bool onCut, string verdict) =>
        Assert.Equal(verdict, BlockReview.Verdict(Facts(done), judged, ups, held, downs, onCut, Settings));

    [Fact]
    public void The_diet_phase_is_the_one_over_most_of_the_block()
    {
        var phases = new[]
        {
            new DietPhase(DietPhases.Maintain, Monday.AddDays(-30), Monday.AddDays(9)),
            new DietPhase(DietPhases.Cut, Monday.AddDays(10), Monday.AddDays(60)),
        };
        Assert.Equal((DietPhases.Cut, false), BlockReview.MostOf(phases, Monday, Monday.AddDays(41)));
        Assert.Equal((DietPhases.Cut, true), BlockReview.MostOf(phases, Monday.AddDays(10), Monday.AddDays(41)));
        Assert.Equal(((string?)null, false), BlockReview.MostOf([], Monday, Monday.AddDays(41)));
    }

    private const string Squat = "barbell-squat";
    private const string Bench = "barbell-bench-press-medium-grip";
    private const string Deadlift = "barbell-deadlift";

    private static readonly PlanWorkout UpperWorkout = new(Upper, "Upper", 60, [new PlanExercise(Bench, 3, 6, 10, null, 120)]);
    private static readonly PlanWorkout LowerWorkout = new(Lower, "Lower", 60, [new PlanExercise(Squat, 3, 6, 10, null, 120), new PlanExercise(Deadlift, 2, 6, 10, null, 120)]);

    /// <summary>
    /// Sets for each done workout: the bench on upper days and squat and deadlift on lower, each lift's kg from
    /// <paramref name="kg"/> by lift and week, at the week's planned reps in reserve plus <paramref name="rirOff"/>.
    /// </summary>
    private static List<CardSet> Sets(IEnumerable<ReviewSession> sessions, Func<string, int, decimal> kg, int rirOff = 0, int benchSets = 3)
    {
        var sets = new List<CardSet>();
        foreach (var session in sessions.Where(row => row.Status == WorkoutStatuses.Done))
        {
            var week = session.Week!.Value;
            var rir = BlockReview.WeekRir(week, 6, false, true) + rirOff;
            var lifts = session.PlanWorkoutId == Upper ? new[] { (Bench, benchSets) } : [(Squat, 3), (Deadlift, 2)];
            foreach (var (lift, count) in lifts)
            {
                for (var set = 0; set < count; set++)
                {
                    sets.Add(new CardSet(lift, new RecordSet(session.Id, session.Date, SetTypes.Working, true, kg(lift, week), 8, rir, null, null)));
                }
            }
        }

        return sets;
    }

    private static ReviewInput Input(List<ReviewSession> sessions, List<CardSet> sets, IReadOnlyList<DietPhase>? phases = null, IReadOnlyList<int>? lighterPlaces = null)
    {
        var facts = BlockReview.Facts(1, sessions, FourDays, lighterPlaces ?? [], false, Monday.AddDays(60), Numbers)!;
        return new ReviewInput(
            1,
            facts,
            FourDays,
            Experience.Some,
            sessions,
            sets,
            new Dictionary<Guid, PlanWorkout> { [Upper] = UpperWorkout, [Lower] = LowerWorkout },
            _ => null,
            phases ?? [],
            [],
            null,
            new ReviewNext(2, null),
            null);
    }

    private static BlockReviewView Review(ReviewInput input) =>
        BlockReview.Review(input, Guid.NewGuid(), null, Splits.UpperLower, Numbers, ExerciseCatalog.Current, _ => ExerciseMeasure.WeightReps);

    [Fact]
    public void Lifts_compare_the_first_two_weeks_with_the_last_two_working_weeks()
    {
        var sessions = Block(1, 6);
        // Squat and deadlift climb 5 kg a week; the bench holds; the lighter week (6) drops and doesn't count. (The
        // planned reps in reserve fall from 3 to 1, so a smaller climb at the same reps is about the same est. max.)
        var sets = Sets(sessions, (lift, week) => week == 6 ? 50 : lift == Bench ? 80 : 100 + (week - 1) * 5m);
        var review = Review(Input(sessions, sets));

        Assert.Equal(ReviewVerdicts.Worked, review.Verdict);
        Assert.Equal((3, 2, 1, 0), (review.Judged, review.Up, review.Held, review.Down));
        var squat = review.Lifts.Single(lift => lift.ExerciseId == Squat);
        Assert.Equal(ReviewTones.Up, squat.Tone);
        Assert.True(squat.Main);
        // Best of weeks 1–2 against best of weeks 4–5, as est. max at 8 reps and the week's reps in reserve.
        Assert.True(squat.To > squat.From);
        Assert.Equal(ReviewTones.Held, review.Lifts.Single(lift => lift.ExerciseId == Bench).Tone);
        Assert.Equal(new ReviewNext(2, null), review.Next);
        // Every planned working set was done, at the planned reps in reserve.
        Assert.Equal(1m, review.SetShare);
        Assert.Equal(review.PlanRir, review.Rir);
        Assert.Equal((24, 24, 0), (review.Done, review.Planned, review.Skipped));
    }

    [Fact]
    public void An_emoms_missed_minutes_show_in_the_share_of_sets_done()
    {
        // The plan says 3 bench sets as a 6-minute EMOM: six sets a day, so three of them is half.
        var emom = UpperWorkout with { Exercises = [UpperWorkout.Exercises[0] with { Format = BlockFormats.Emom, Minutes = 6 }] };
        var sessions = Block(1, 6);
        decimal? Share(int benchSets) => Review(Input(sessions, Sets(sessions, (_, _) => 80, benchSets: benchSets)) with
        {
            Workouts = new Dictionary<Guid, PlanWorkout> { [Upper] = emom, [Lower] = LowerWorkout },
        }).SetShare;

        Assert.Equal(1m, Share(6));
        // 3 + 5 of the 6 + 5 planned.
        Assert.Equal(0.73m, Share(3));
    }

    [Fact]
    public void Holding_on_a_cut_counts_as_up_and_further_from_failure_is_a_tip_when_nothing_moved()
    {
        var sessions = Block(1, 6);
        var held = Sets(sessions, (_, week) => week == 6 ? 50 : 100);
        var cut = new[] { new DietPhase(DietPhases.Cut, Monday.AddDays(-7), Monday.AddDays(60)) };
        var onCut = Review(Input(sessions, held, cut));
        Assert.Equal(ReviewVerdicts.Worked, onCut.Verdict);
        Assert.Equal(DietPhases.Cut, onCut.Body.Phase);
        Assert.True(onCut.Body.PhaseAll);

        // Not on a cut, the same lifts didn't move; stopping 2 reps further from failure than planned is the tip.
        var easy = Sets(sessions, (_, week) => week == 6 ? 50 : 100, rirOff: 2);
        var flat = Review(Input(sessions, easy));
        Assert.Equal(ReviewVerdicts.Flat, flat.Verdict);
        Assert.Equal(ReviewTips.FurtherFromFailure, flat.Tip?.Kind);
        Assert.Equal(2m, flat.Tip?.Value);
    }

    [Fact]
    public void Under_half_done_is_too_little_to_tell_with_fewer_days_as_the_tip()
    {
        // Two of the four days a week happened, and none in the last week: 10 of 24.
        var sessions = Block(1, 6, status: place => place % 4 < 2 && place < 20 ? WorkoutStatuses.Done : WorkoutStatuses.Skipped);
        var sets = Sets(sessions, (_, week) => 100 + week * 2.5m);
        var review = Review(Input(sessions, sets));
        Assert.Equal(ReviewVerdicts.Little, review.Verdict);
        Assert.Equal((10, 24, 14), (review.Done, review.Planned, review.Skipped));
        // About 2 days a week happened, of 4.
        Assert.Equal(new ReviewTip(ReviewTips.FewerDays, Value: 2, Count: 4), review.Tip);
    }

    [Fact]
    public void Race_weeks_half_sets_arent_counted_as_missed()
    {
        // A 10K on Sunday 22 November: race week (16–21) has half the sets, and its easy days run to the 25th, so
        // weeks 3 and 4 are left out of the sets counted (Race day).
        var sessions = Block(1, 6);
        var sets = Sets(sessions, (lift, week) => week == 6 ? 50 : 100 + (week - 1) * 5m);
        var raceWeek = sessions.Where(row => row.Week == 3).Select(row => row.Id).ToHashSet();
        var halved = sets
            .Where((row, index) => !raceWeek.Contains(row.Set.WorkoutId)
                || !sets.Take(index).Any(before => before.Set.WorkoutId == row.Set.WorkoutId && before.ExerciseId == row.ExerciseId))
            .ToList();
        var without = Review(Input(sessions, halved));
        Assert.True(without.SetShare < 1m);
        Assert.Equal(5.2m, without.Muscles.Single(muscle => muscle.Muscle == "chest").Sets);

        var race = new LifeEntry(Guid.NewGuid(), LifeKinds.Race, Monday.AddDays(20), Monday.AddDays(20), RaceTypes.TenK, [], null, [], new Dictionary<Guid, int>(), null, null);
        var windows = Races.Windows([race], Numbers.Race);
        var review = Review(Input(sessions, halved) with { Races = windows });
        Assert.Equal(1m, review.SetShare);
        Assert.Equal(6m, review.Muscles.Single(muscle => muscle.Muscle == "chest").Sets);
        Assert.Equal((24, 24), (review.Done, review.Planned));
    }

    [Fact]
    public void A_muscle_under_its_aim_is_a_tip_with_an_exercise_that_works_it()
    {
        var sessions = Block(1, 6);
        // One bench set a day: chest gets 2 sets a week against an aim of 10–14.
        var sets = Sets(sessions, (lift, week) => week == 6 ? 50 : 100 + (week - 1) * 5m, benchSets: 1);
        var review = Review(Input(sessions, sets));
        Assert.Equal(new VolumeTarget(10, 14), review.Aim);
        var chest = review.Muscles.Single(muscle => muscle.Muscle == "chest");
        Assert.True(chest.Under);
        Assert.Equal(2m, chest.Sets);
        Assert.True(review.SetShare < 1m);
        Assert.Equal(ReviewTips.UnderAim, review.Tip?.Kind);
        Assert.Equal(Bench, review.Tip?.ExerciseId);
    }

    [Fact]
    public void A_muscle_under_its_aim_block_after_block_says_for_how_many_blocks_running()
    {
        // Chest gets 2 sets a week in both blocks: block 2's tip says it's the 2nd block running.
        var sessions = Block(1, 6).Concat(Block(2, 6, first: 24)).ToList();
        var sets = Sets(sessions, (lift, week) => week == 6 ? 50 : 100 + (week - 1) * 5m, benchSets: 1);
        var facts = new[] { 1, 2 }.Select(block => BlockReview.Facts(block, sessions, FourDays, [], false, Monday.AddDays(100), Numbers)!).ToList();
        BlockReviewView ReviewOf(BlockFacts block, IReadOnlyDictionary<string, int> before) =>
            Review(Input(sessions, sets) with { Block = block.Block, Facts = block, Streaks = before });

        var reviews = BlockReviews.InOrder(facts, ReviewOf, Settings);
        Assert.Equal((ReviewTips.UnderAim, "chest", (int?)null), (reviews[1].Tip?.Kind, reviews[1].Tip?.Muscle, reviews[1].Tip?.Count));
        Assert.Equal((ReviewTips.UnderAim, "chest", (int?)2), (reviews[2].Tip?.Kind, reviews[2].Tip?.Muscle, reviews[2].Tip?.Count));
        Assert.Equal((1, 2), (reviews[1].Muscles.Single(muscle => muscle.Muscle == "chest").Blocks, reviews[2].Muscles.Single(muscle => muscle.Muscle == "chest").Blocks));

        // Without the block before it, the run starts again.
        Assert.Null(BlockReviews.InOrder([facts[1]], ReviewOf, Settings)[2].Tip?.Count);
    }

    [Fact]
    public void A_muscle_under_block_after_block_comes_before_one_further_under_in_this_block()
    {
        var sessions = Block(1, 6);
        var sets = Sets(sessions, (lift, week) => week == 6 ? 50 : 100 + (week - 1) * 5m, benchSets: 1);
        var plain = Review(Input(sessions, sets));
        Assert.Equal("chest", plain.Tip?.Muscle);

        // Another muscle under its aim, by less than chest, but for the 3rd block running: it's the tip.
        var other = plain.Muscles.First(muscle => muscle.Muscle != "chest" && BlockReview.UnderBy(muscle, plain.Aim, Settings));
        var streaked = Review(Input(sessions, sets) with { Streaks = new Dictionary<string, int> { [other.Muscle] = 2, ["chest"] = 0 } });
        Assert.Equal((other.Muscle, (int?)3), (streaked.Tip?.Muscle, streaked.Tip?.Count));
    }

    [Fact]
    public void Streaks_carry_the_muscles_still_under_and_drop_the_rest()
    {
        var aim = new VolumeTarget(10, 14);
        var review = Review(Input(Block(1, 6), Sets(Block(1, 6), (lift, week) => 100m))) with
        {
            Aim = aim,
            Muscles = [new ReviewMuscle("chest", 4, true), new ReviewMuscle("quadriceps", 9, true), new ReviewMuscle("hamstrings", 7.5m, true)],
        };
        var after = BlockReview.StreaksAfter(review, new Dictionary<string, int> { ["chest"] = 1, ["quadriceps"] = 2, ["glutes"] = 1 }, Settings);
        // Chest under again (2 blocks), hamstrings new (1); quads only 1 under, glutes not listed: both drop.
        Assert.Equal(new Dictionary<string, int> { ["chest"] = 2, ["hamstrings"] = 1 }, after);
    }

    [Fact]
    public void Another_plans_sets_count_toward_sets_a_week_over_the_working_weeks()
    {
        var sessions = Block(1, 6);
        var sets = Sets(sessions, (lift, week) => week == 6 ? 50 : 100 + (week - 1) * 5m, benchSets: 1);
        // Another plan's bench on each Saturday: 4 working sets and a warm-up. Weeks 1–5 count (20 sets over 5 weeks,
        // 4 a week); the lighter week's and the warm-ups don't.
        var other = Guid.NewGuid();
        var others = Enumerable.Range(0, 6)
            .SelectMany(week => Enumerable.Repeat(SetTypes.Working, 4).Append(SetTypes.Warmup)
                .Select(type => new OtherSet(other, Monday.AddDays(week * 7 + 5), Bench, type)))
            .ToList();
        var review = Review(Input(sessions, sets) with { Others = others });
        var chest = review.Muscles.Single(muscle => muscle.Muscle == "chest");
        Assert.Equal(6m, chest.Sets);
        Assert.Equal([other], review.With);

        // With none, the review is the plan's alone.
        Assert.Null(Review(Input(sessions, sets)).With);
    }
}

[Collection(ApiCollection.Name)]
public sealed class BlockReviewEndpointTests(ApiFactory factory)
{
    private static readonly DateOnly Monday = new(2026, 11, 2);

    private static object Answers(string goal = "muscle") => new
    {
        goal,
        weekdays = new[] { 0, 1, 3, 4 },
        minutes = 60,
        experience = "some",
        equipment = new[] { "gym" },
        goEasy = Array.Empty<string>(),
        timeZone = "UTC",
    };

    /// <summary>A plan workout done at its place, each of its exercises 3 sets of 8 at <paramref name="kg"/>.</summary>
    private static async Task Do(HttpClient client, JsonElement workout, int position, DateOnly day, decimal kg, string status = "done")
    {
        var sets = status == "done"
            ? workout.GetProperty("exercises").EnumerateArray()
                .SelectMany(exercise => Enumerable.Range(0, 3).Select(_ => (object)new
                {
                    exerciseId = exercise.GetProperty("exerciseId").GetString(),
                    block = 0,
                    type = "working",
                    kg,
                    reps = 8,
                    rir = 2,
                    doneAt = DateTimeOffset.UtcNow,
                }))
                .ToArray()
            : [];
        var response = await client.PutAsJsonAsync($"/api/workouts/{Guid.NewGuid()}", new
        {
            date = day,
            timeZone = "UTC",
            status,
            planWorkoutId = workout.GetProperty("id").GetGuid(),
            sequencePosition = position,
            sets,
        });
        Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
    }

    private static async Task LogFood(HttpClient client, DateOnly day, int kcal, int protein)
    {
        var response = await client.PostAsJsonAsync("/api/log-entries", new
        {
            idempotencyKey = $"review-{day:yyyy-MM-dd}",
            localDate = day,
            timeZone = "UTC",
            time = "07:00",
            name = "Fictional stew",
            kcal,
            protein,
            fat = 10,
            carbs = 30,
        });
        Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
    }

    private static JsonElement GymPlan(JsonElement plans) =>
        plans.GetProperty("plans").EnumerateArray().First(plan => plan.GetProperty("kind").GetString() == "gym");

    [Fact]
    public async Task A_block_once_over_has_a_review_Up_next_offers_until_it_is_opened()
    {
        factory.Clock.UtcNow = new DateTimeOffset(Monday.ToDateTime(new TimeOnly(8, 0)), TimeSpan.Zero);
        var client = factory.AsUser(TestData.NewUser("block-review"));
        await TestData.PutWeighIn(client, $"{Monday:yyyy-MM-dd}", """{"kg":83.6,"timeZone":"UTC"}""");
        await TestData.PutProfile(client, TestData.Profile(timeZone: "UTC"));
        var made = await (await client.PutAsJsonAsync("/api/plan", Answers())).Content.ReadFromJsonAsync<JsonElement>();
        var id = made.GetProperty("id").GetGuid();
        var workouts = made.GetProperty("workouts").EnumerateArray().ToList();
        var perWeek = 4;
        var blockWeeks = made.GetProperty("blockWeeks").GetInt32();

        // A Hyrox plan beside it: its Strength workout on Wednesday of week 2 counts toward the review's sets a week.
        var hyrox = await (await client.PostAsJsonAsync("/api/plans/library/hyrox-3", new { weekdays = new[] { 2, 5, 6 } })).Content.ReadFromJsonAsync<JsonElement>();

        // The whole first block but its last workout, logged by Friday of week 6: lifts climb each week, one skipped.
        factory.Clock.UtcNow = new DateTimeOffset(Monday.AddDays(39).ToDateTime(new TimeOnly(8, 0)), TimeSpan.Zero);
        var places = perWeek * blockWeeks;
        await Do(client, hyrox.GetProperty("workouts")[0], 0, Monday.AddDays(9), 40);
        for (var place = 0; place < places - 1; place++)
        {
            var week = place / perWeek;
            var day = Monday.AddDays(week * 7 + new[] { 0, 1, 3, 4 }[place % perWeek]);
            await Do(client, workouts[place % workouts.Count], place, day, 60 + week * 2.5m, place == 5 ? "skipped" : "done");
        }

        var running = await client.GetAsync($"/api/plans/{id}/blocks/1/review");
        Assert.Equal(HttpStatusCode.Conflict, running.StatusCode);
        Assert.Equal(JsonValueKind.Null, GymPlan(await client.GetFromJsonAsync<JsonElement>("/api/plan")).GetProperty("review").ValueKind);

        // The block's last workout: it's over, and Up next offers its review.
        await Do(client, workouts[(places - 1) % workouts.Count], places - 1, Monday.AddDays(39), 60 + (blockWeeks - 1) * 2.5m);
        var due = GymPlan(await client.GetFromJsonAsync<JsonElement>("/api/plan")).GetProperty("review");
        Assert.Equal(1, due.GetProperty("block").GetInt32());
        Assert.Equal(blockWeeks, due.GetProperty("weeks").GetInt32());

        var review = await client.GetFromJsonAsync<JsonElement>($"/api/plans/{id}/blocks/1/review");
        Assert.Equal(due.GetProperty("verdict").GetString(), review.GetProperty("verdict").GetString());
        Assert.Equal(ReviewVerdicts.Worked, review.GetProperty("verdict").GetString());
        Assert.Equal(places - 1, review.GetProperty("done").GetInt32());
        Assert.Equal(1, review.GetProperty("skipped").GetInt32());
        Assert.Equal(places, review.GetProperty("planned").GetInt32());
        Assert.Equal(2, review.GetProperty("next").GetProperty("block").GetInt32());
        Assert.Equal(blockWeeks - 1, review.GetProperty("lastWorking").GetInt32());
        Assert.True(review.GetProperty("lifts").GetArrayLength() > 0);
        Assert.Equal(JsonValueKind.Null, review.GetProperty("answer").ValueKind);
        Assert.Equal([hyrox.GetProperty("id").GetGuid()], review.GetProperty("with").EnumerateArray().Select(item => item.GetGuid()).ToArray());

        // The block ended today: its food counts as logged, and is out of the average until the day is over.
        await LogFood(client, Monday.AddDays(38), 2400, 150);
        await LogFood(client, Monday.AddDays(39), 300, 20);
        var body = (await client.GetFromJsonAsync<JsonElement>($"/api/plans/{id}/blocks/1/review")).GetProperty("body");
        Assert.Equal((2400, 2), (body.GetProperty("kcal").GetInt32(), body.GetProperty("loggedDays").GetInt32()));
        factory.Clock.UtcNow = factory.Clock.UtcNow.AddDays(1);
        body = (await client.GetFromJsonAsync<JsonElement>($"/api/plans/{id}/blocks/1/review")).GetProperty("body");
        Assert.Equal((1350, 2), (body.GetProperty("kcal").GetInt32(), body.GetProperty("loggedDays").GetInt32()));

        // History's block has the verdict, not seen yet.
        var block = (await client.GetFromJsonAsync<JsonElement>($"/api/plans/{id}/history")).GetProperty("blocks")[0];
        Assert.Equal(ReviewVerdicts.Worked, block.GetProperty("verdict").GetString());
        Assert.False(block.GetProperty("seen").GetBoolean());

        // Opening it marks it seen: Up next stops offering it. Then the answer is kept.
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PutAsJsonAsync($"/api/plans/{id}/blocks/1/review", new { answer = 3 })).StatusCode);
        Assert.True((await client.PutAsJsonAsync($"/api/plans/{id}/blocks/1/review", new { answer = (int?)null })).IsSuccessStatusCode);
        Assert.Equal(JsonValueKind.Null, GymPlan(await client.GetFromJsonAsync<JsonElement>("/api/plan")).GetProperty("review").ValueKind);
        Assert.True((await client.PutAsJsonAsync($"/api/plans/{id}/blocks/1/review", new { answer = 5 })).IsSuccessStatusCode);
        Assert.Equal(5, (await client.GetFromJsonAsync<JsonElement>($"/api/plans/{id}/blocks/1/review")).GetProperty("answer").GetInt32());
        Assert.True((await client.GetFromJsonAsync<JsonElement>($"/api/plans/{id}/history")).GetProperty("blocks")[0].GetProperty("seen").GetBoolean());

        // Someone else's plan isn't there; a block with no workouts isn't either.
        var other = factory.AsUser(TestData.NewUser("block-review-other"));
        Assert.Equal(HttpStatusCode.NotFound, (await other.GetAsync($"/api/plans/{id}/blocks/1/review")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await other.PutAsJsonAsync($"/api/plans/{id}/blocks/1/review", new { answer = 5 })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync($"/api/plans/{id}/blocks/2/review")).StatusCode);
    }

    private static async Task<List<JsonElement>> Blocks(HttpClient client, Guid id) =>
        [.. (await client.GetFromJsonAsync<JsonElement>($"/api/plans/{id}/history")).GetProperty("blocks").EnumerateArray()];

    /// <summary>Block 1's review is out only once the last of its places is done, and counts them all.</summary>
    private static async Task OverAfter(HttpClient client, Guid id, List<JsonElement> workouts, int next, int places)
    {
        for (var place = next; place < places; place++)
        {
            Assert.Equal((place, HttpStatusCode.Conflict), (place, (await client.GetAsync($"/api/plans/{id}/blocks/1/review")).StatusCode));
            await Do(client, workouts[place % workouts.Count], place, Monday.AddDays(place), 60);
        }

        var review = await client.GetFromJsonAsync<JsonElement>($"/api/plans/{id}/blocks/1/review");
        Assert.Equal(places, review.GetProperty("planned").GetInt32());
        Assert.Equal(places, review.GetProperty("done").GetInt32());
    }

    [Fact]
    public async Task A_block_whose_days_changed_is_over_after_the_weeks_it_had()
    {
        factory.Clock.UtcNow = new DateTimeOffset(Monday.ToDateTime(new TimeOnly(8, 0)), TimeSpan.Zero);
        var client = factory.AsUser(TestData.NewUser("block-review-days"));
        object Days(params int[] weekdays) => new
        {
            goal = "muscle", split = "full_body", weekdays, minutes = 60, experience = "some", equipment = new[] { "gym" }, goEasy = Array.Empty<string>(), timeZone = "UTC",
        };
        var made = await (await client.PutAsJsonAsync("/api/plan", Days(0, 3))).Content.ReadFromJsonAsync<JsonElement>();
        var workouts = made.GetProperty("workouts").EnumerateArray().ToList();
        factory.Clock.UtcNow = factory.Clock.UtcNow.AddDays(30);
        // Four weeks of two, then two weeks of three: 14 workouts.
        for (var place = 0; place < 8; place++)
        {
            await Do(client, workouts[place % workouts.Count], place, Monday.AddDays(place), 60);
        }

        Assert.True((await client.PutAsJsonAsync("/api/plan", Days(0, 2, 4))).IsSuccessStatusCode);

        await OverAfter(client, made.GetProperty("id").GetGuid(), workouts, 8, 14);
    }

    [Fact]
    public async Task A_lighter_week_taken_partway_through_a_week_is_done_before_the_block_is_over()
    {
        factory.Clock.UtcNow = new DateTimeOffset(Monday.ToDateTime(new TimeOnly(8, 0)), TimeSpan.Zero);
        var client = factory.AsUser(TestData.NewUser("block-review-mid-week"));
        var made = await (await client.PutAsJsonAsync("/api/plan", Answers())).Content.ReadFromJsonAsync<JsonElement>();
        var workouts = made.GetProperty("workouts").EnumerateArray().ToList();
        factory.Clock.UtcNow = factory.Clock.UtcNow.AddDays(30);
        for (var place = 0; place < 6; place++)
        {
            await Do(client, workouts[place % workouts.Count], place, Monday.AddDays(place), 60);
        }

        // Halfway through week 2 of four: its lighter week is the four from here.
        Assert.True((await client.PutAsJsonAsync("/api/plan/lighter", new { position = 6 })).IsSuccessStatusCode);

        await OverAfter(client, made.GetProperty("id").GetGuid(), workouts, 6, 10);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task A_block_left_for_Start_the_block_again_is_judged_on_its_own_weeks(bool lighterNext)
    {
        factory.Clock.UtcNow = new DateTimeOffset(Monday.ToDateTime(new TimeOnly(8, 0)), TimeSpan.Zero);
        var client = factory.AsUser(TestData.NewUser($"block-review-again-{lighterNext}"));
        var made = await (await client.PutAsJsonAsync("/api/plan", Answers())).Content.ReadFromJsonAsync<JsonElement>();
        var id = made.GetProperty("id").GetGuid();
        var workouts = made.GetProperty("workouts").EnumerateArray().ToList();

        // Three weeks of the block, then four weeks away.
        factory.Clock.UtcNow = factory.Clock.UtcNow.AddDays(18);
        for (var place = 0; place < 12; place++)
        {
            await Do(client, workouts[place % workouts.Count], place, Monday.AddDays(place / 4 * 7 + new[] { 0, 1, 3, 4 }[place % 4]), 60 + place / 4 * 2.5m);
        }

        factory.Clock.UtcNow = factory.Clock.UtcNow.AddDays(28);
        if (lighterNext)
        {
            // Asked for, but the block starts again before its first workout.
            Assert.True((await client.PutAsJsonAsync("/api/plan/lighter", new { position = 12 })).IsSuccessStatusCode);
            factory.Clock.UtcNow = factory.Clock.UtcNow.AddMinutes(1);
        }

        var again = await (await client.PutAsJsonAsync("/api/plan/return", new { choice = "again" })).Content.ReadFromJsonAsync<JsonElement>();

        // The block left is over, half done and judged on the three weeks it had. Up next doesn't ask about it.
        Assert.Equal(JsonValueKind.Null, again.GetProperty("review").ValueKind);
        var left = Assert.Single(await Blocks(client, id));
        Assert.Equal(ReviewVerdicts.Worked, left.GetProperty("verdict").GetString());
        var review = await client.GetFromJsonAsync<JsonElement>($"/api/plans/{id}/blocks/1/review");
        Assert.Equal((12, 24, 3), (review.GetProperty("done").GetInt32(), review.GetProperty("planned").GetInt32(), review.GetProperty("lastWorking").GetInt32()));
        Assert.True((await client.PutAsJsonAsync($"/api/plans/{id}/blocks/1/review", new { answer = 5 })).IsSuccessStatusCode);

        // The one begun again is a block of its own: a week in, with none of the first one's workouts or answer.
        var today = Monday.AddDays(46);
        await Do(client, again.GetProperty("workouts")[0], 0, today, 50);
        var blocks = await Blocks(client, id);
        Assert.Equal([(1, 12), (2, 1)], blocks.Select(item => (item.GetProperty("block").GetInt32(), item.GetProperty("done").GetInt32())));
        Assert.Equal(today, DateOnly.Parse(blocks[1].GetProperty("from").GetString()!));
        Assert.Equal((JsonValueKind.Null, false), (blocks[1].GetProperty("verdict").ValueKind, blocks[1].GetProperty("seen").GetBoolean()));
        Assert.Equal(HttpStatusCode.Conflict, (await client.GetAsync($"/api/plans/{id}/blocks/2/review")).StatusCode);
        Assert.Equal(12, (await client.GetFromJsonAsync<JsonElement>($"/api/plans/{id}/blocks/1/review")).GetProperty("done").GetInt32());
    }

    [Fact]
    public async Task A_block_that_runs_again_after_Change_has_its_review_offered_once_it_ends()
    {
        factory.Clock.UtcNow = new DateTimeOffset(Monday.ToDateTime(new TimeOnly(8, 0)), TimeSpan.Zero);
        var client = factory.AsUser(TestData.NewUser("block-review-change"));
        var made = await (await client.PutAsJsonAsync("/api/plan", Answers())).Content.ReadFromJsonAsync<JsonElement>();
        var id = made.GetProperty("id").GetGuid();
        var workouts = made.GetProperty("workouts").EnumerateArray().ToList();
        async Task DoPlaces(int from, int to, DateOnly start)
        {
            for (var place = from; place < to; place++)
            {
                await Do(client, workouts[place % workouts.Count], place, start.AddDays((place - from) / 4 * 7 + new[] { 0, 1, 3, 4 }[place % 4]), 60);
            }
        }

        // Block 1 whole, its review opened, half of block 2, then four weeks away.
        factory.Clock.UtcNow = factory.Clock.UtcNow.AddDays(60);
        await DoPlaces(0, 36, Monday);
        Assert.True((await client.PutAsJsonAsync($"/api/plans/{id}/blocks/1/review", new { answer = 5 })).IsSuccessStatusCode);
        factory.Clock.UtcNow = factory.Clock.UtcNow.AddDays(28);

        // The block Start the block again leaves has its review opened in Plan history, then the answer is changed.
        Assert.True((await client.PutAsJsonAsync("/api/plan/return", new { choice = "again" })).IsSuccessStatusCode);
        Assert.True((await client.PutAsJsonAsync($"/api/plans/{id}/blocks/2/review", new { answer = 10 })).IsSuccessStatusCode);
        Assert.True((await client.DeleteAsync("/api/plan/return")).IsSuccessStatusCode);

        // The block goes on and ends: that review is a new one. Block 1's stays opened.
        factory.Clock.UtcNow = factory.Clock.UtcNow.AddDays(21);
        await DoPlaces(36, 48, Monday.AddDays(88));
        var due = GymPlan(await client.GetFromJsonAsync<JsonElement>("/api/plan")).GetProperty("review");
        Assert.Equal(JsonValueKind.Object, due.ValueKind);
        Assert.Equal(2, due.GetProperty("block").GetInt32());
        Assert.Equal([(1, true), (2, false)], (await Blocks(client, id)).Select(item => (item.GetProperty("block").GetInt32(), item.GetProperty("seen").GetBoolean())));
        Assert.Equal(JsonValueKind.Null, (await client.GetFromJsonAsync<JsonElement>($"/api/plans/{id}/blocks/2/review")).GetProperty("answer").ValueKind);
    }

    [Fact]
    public async Task A_finished_blocks_review_is_still_offered_after_the_next_one_is_left_for_a_new_split()
    {
        factory.Clock.UtcNow = new DateTimeOffset(Monday.ToDateTime(new TimeOnly(8, 0)), TimeSpan.Zero);
        var client = factory.AsUser(TestData.NewUser("block-review-split"));
        var made = await (await client.PutAsJsonAsync("/api/plan", Answers())).Content.ReadFromJsonAsync<JsonElement>();
        var workouts = made.GetProperty("workouts").EnumerateArray().ToList();

        // Block 1 whole, and the first workout of block 2.
        factory.Clock.UtcNow = factory.Clock.UtcNow.AddDays(42);
        for (var place = 0; place < 25; place++)
        {
            await Do(client, workouts[place % workouts.Count], place, Monday.AddDays(place / 4 * 7 + new[] { 0, 1, 3, 4 }[place % 4]), 60 + place / 4 * 2.5m);
        }

        var due = GymPlan(await client.GetFromJsonAsync<JsonElement>("/api/plan")).GetProperty("review");
        Assert.Equal(1, due.GetProperty("block").GetInt32());

        // Two days a week from here: other workouts, from the first one again.
        var changed = await client.PutAsJsonAsync("/api/plan", new { goal = "muscle", weekdays = new[] { 0, 3 }, minutes = 60, experience = "some", equipment = new[] { "gym" }, goEasy = Array.Empty<string>(), timeZone = "UTC" });
        var plan = await changed.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(made.GetProperty("id").GetGuid(), plan.GetProperty("id").GetGuid());
        Assert.Equal(JsonValueKind.Null, plan.GetProperty("lastPosition").ValueKind);

        due = GymPlan(await client.GetFromJsonAsync<JsonElement>("/api/plan")).GetProperty("review");
        Assert.Equal(JsonValueKind.Object, due.ValueKind);
        Assert.Equal(1, due.GetProperty("block").GetInt32());
    }
}
