using System.Net.Http.Json;
using System.Text.Json;
using GymBro.Api.Training;

namespace GymBro.Api.Tests;

/// <summary>
/// Planned against done, plan by plan (docs/training.md → Workout numbers → Your plans this week): each plan's days in
/// a week, what it planned in sets or minutes, and what its workouts and extras did.
/// </summary>
public sealed class PlanWeeksTests
{
    private static readonly TrainingNumbers Numbers = TrainingNumbers.Current;

    // Monday 14 Dec 2026; today is the Friday.
    private static readonly DateOnly Monday = new(2026, 12, 14);
    private static readonly DateOnly Friday = Monday.AddDays(4);

    private static PlanExercise Lift(string id, int sets = 3, int grow = 0) => new(id, sets, 8, 12, null, 120, Grow: grow);

    private static PlanWorkout Workout(string name, int minutes, params PlanExercise[] exercises) => new(Guid.NewGuid(), name, minutes, exercises);

    private static PlanContent Content(int[] weekdays, IReadOnlyList<PlanWorkout> workouts, string log = PlanLogs.Sets, int blockWeeks = 6, bool lighterWeek = true, string split = Splits.UpperLower) =>
        new(PlanContent.CurrentFormat, null, log, PlanGoals.Muscle, weekdays, 60, Experience.Some, [], [], false, split, false, false, blockWeeks, lighterWeek, workouts);

    // Upper / Lower on Mon, Tue, Thu and Fri: four workouts of four lifts, three sets each (12 sets).
    private static readonly IReadOnlyList<PlanWorkout> Gym =
    [
        .. new[] { "Upper A", "Lower A", "Upper B", "Lower B" }.Select(name => Workout(name, 55, Lift("a"), Lift("b"), Lift("c"), Lift("d"))),
    ];

    private static PlanWeekPlan GymPlan(DateOnly? start = null, int blockWeeks = 6, IReadOnlyList<PlanWeekVersion>? versions = null, bool main = false) =>
        new(Guid.NewGuid(), PlanKinds.Gym, main, start ?? Monday.AddDays(-35), null, Content([0, 1, 3, 4], Gym, blockWeeks: blockWeeks), Versions: versions);

    /// <summary>A plan workout done on <paramref name="day"/> at <paramref name="position"/>, with its stamp.</summary>
    private static PlanWeekSession Done(PlanWeekPlan plan, DateOnly day, int position, decimal sets = 12, int seconds = 3300, string status = WorkoutStatuses.Done)
    {
        var at = PlanRecord.BlockAt(position, BlockCount.Of(plan.Current, []));
        return new(plan.Id, day, status, null, plan.Current.Workouts[position % plan.Current.Workouts.Count].Id, position, at.Block, at.Week, null, sets, seconds);
    }

    [Fact]
    public void An_emom_plans_a_set_each_minute_also_in_the_lighter_week()
    {
        IReadOnlyList<PlanWorkout> days = [Workout("Bells", 40, Lift("a", 4), Lift("b", 10) with { Format = BlockFormats.Emom, Minutes = 12 }, Lift("c", 10) with { Superset = true })];
        var plan = GymPlan() with { Current = Content([0], days) };

        var line = PlanWeeks.Line(plan, Monday, [Done(plan, Monday, 0, 28)], Friday, Numbers)!;
        Assert.Equal((28, 28m), (line.Planned, line.Amount));

        // Week 6: the lift's sets halve and the EMOM's don't.
        var lighter = PlanWeeks.Line(plan, Monday, [Done(plan, Monday, 5, 26)], Friday, Numbers)!;
        Assert.Equal((26, 26m), (lighter.Planned, lighter.Amount));
    }

    [Fact]
    public void A_gym_week_plans_each_days_sets_and_counts_the_hard_sets_done()
    {
        var plan = GymPlan();
        // Five weeks of four done before (places 0–19), then Mon, Tue (two sets short) and Thu this week.
        var before = Enumerable.Range(0, 20).Select(place => Done(plan, Monday.AddDays(-35 + place / 4 * 7 + new[] { 0, 1, 3, 4 }[place % 4]), place));
        List<PlanWeekSession> sessions = [.. before, Done(plan, Monday, 20), Done(plan, Monday.AddDays(1), 21, 10), Done(plan, Monday.AddDays(3), 22)];

        var line = PlanWeeks.Line(plan, Monday, sessions, Friday, Numbers)!;

        Assert.Equal(PlanWeekUnits.Sets, line.Unit);
        Assert.Equal([Monday, Monday.AddDays(1), Monday.AddDays(3), Friday], line.Days);
        // Week 6 of 6 is the block's lighter week: each lift's three sets halve to two (rounded up), so 8 a day.
        Assert.Equal((3, 0, 32, 34m), (line.Done, line.Extra, line.Planned, line.Amount));

        // A week of the block that works plans every set: 48.
        var working = PlanWeeks.Line(plan, Monday.AddDays(-7), sessions, Friday, Numbers)!;
        Assert.Equal((4, 48, 48m), (working.Done, working.Planned, working.Amount));
    }

    [Fact]
    public void A_missed_day_plans_the_workout_still_next_and_a_skip_is_planned_but_not_done()
    {
        var plan = GymPlan(Monday, blockWeeks: 4);
        // Mon done, Tue skipped, Thu nothing; Friday still to come.
        List<PlanWeekSession> sessions = [Done(plan, Monday, 0), Done(plan, Monday.AddDays(1), 1, 0, 0, WorkoutStatuses.Skipped)];

        var line = PlanWeeks.Line(plan, Monday, sessions, Friday, Numbers)!;

        Assert.Equal((4, 1, 48, 12m), (line.Days.Count, line.Done, line.Planned, line.Amount));
    }

    [Fact]
    public void A_lighter_week_asked_for_and_missed_was_still_planned_after_the_plan_starts_again()
    {
        // Go lighter from place 4, nothing done that week, then a new split the Monday after.
        var old = Content([0, 1, 3, 4], Gym);
        var split = Content([0, 1, 3, 4], [Workout("Full body", 55, Lift("a"), Lift("b"))]);
        var plan = GymPlan(Monday.AddDays(-7)) with
        {
            Current = split,
            LighterAt = [new(4, old)],
            Versions = [new(1, Monday.AddDays(-7), old), new(2, Monday.AddDays(7), split)],
        };
        var before = Enumerable.Range(0, 4)
            .Select(place => new PlanWeekSession(plan.Id, Monday.AddDays(-7 + old.Weekdays[place]), WorkoutStatuses.Done, null, Gym[place].Id, place, 1, 1, 1, 12, 3300))
            .ToList();

        var line = PlanWeeks.Line(plan, Monday, before, Monday.AddDays(8), Numbers)!;

        // Each lift's three sets halve to two (rounded up): 8 a day.
        Assert.Equal((0, 32), (line.Done, line.Planned));
    }

    [Fact]
    public void Growth_adds_at_its_step_weeks()
    {
        // One lift grows a set at each step week reached. Two weeks done at two a week: this week is the block's third.
        var lift = Lift("a", 3, grow: 1);
        IReadOnlyList<PlanWorkout> growing = [Workout("Full", 55, lift, Lift("b"))];
        var plan = new PlanWeekPlan(Guid.NewGuid(), PlanKinds.Gym, false, Monday.AddDays(-14), null, Content([0, 3], growing, blockWeeks: 6));
        List<PlanWeekSession> sessions = [.. Enumerable.Range(0, 4).Select(place => Done(plan, Monday.AddDays(-14 + place / 2 * 7 + place % 2 * 3), place, 6))];
        var steps = Growth.StepWeeks(null, Numbers.Priorities);
        var grown = Growth.SetsFor(lift, 3, steps, false, Numbers.Priorities);
        Assert.True(grown > 3);

        var line = PlanWeeks.Line(plan, Monday, sessions, Friday, Numbers)!;

        Assert.Equal(2 * (grown + 3), line.Planned);
        // A week of the block before the first step plans only the base.
        Assert.Equal(2 * 6, PlanWeeks.Line(plan, Monday.AddDays(-14), sessions, Friday, Numbers)!.Planned);
    }

    [Fact]
    public void A_cardio_week_counts_minutes_and_an_extra_counts_without_being_planned()
    {
        IReadOnlyList<PlanWorkout> runs = [Workout("Easy run", 40), Workout("Intervals", 45), Workout("Long run", 60)];
        var plan = new PlanWeekPlan(Guid.NewGuid(), PlanKinds.Cardio, false, Monday.AddDays(-7), null, Content([1, 3, 6], runs, split: Splits.Custom));
        List<PlanWeekSession> sessions =
        [
            new(plan.Id, Monday.AddDays(1), WorkoutStatuses.Done, null, runs[0].Id, 3, null, null, null, 0, 40 * 60),
            // A run done outside the plan on Wednesday, linked to it as extra.
            new(plan.Id, Monday.AddDays(2), WorkoutStatuses.Done, PlanLinks.Extra, null, null, null, null, null, 0, 25 * 60 + 20),
        ];

        var line = PlanWeeks.Line(plan, Monday, sessions, Friday, Numbers)!;

        Assert.Equal(PlanWeekUnits.Minutes, line.Unit);
        Assert.Equal([Monday.AddDays(1), Monday.AddDays(3), Monday.AddDays(6)], line.Days);
        // Tue's 40, then the places after it: Intervals 45 and Long run 60. Done: 40 + 25 (to the minute).
        Assert.Equal((1, 1, 145, 65m), (line.Done, line.Extra, line.Planned, line.Amount));
    }

    [Fact]
    public void Life_takes_days_out_and_a_plan_counts_only_while_it_ran()
    {
        var plan = GymPlan();
        var away = new LifeEntry(Guid.NewGuid(), LifeKinds.Away, Monday, Monday.AddDays(1), LifeModes.None, [], null, [], new Dictionary<Guid, int>(), null, null);
        var line = PlanWeeks.Line(plan, Monday, [], Friday, Numbers, new LifeCalendar([away]))!;
        Assert.Equal([Monday.AddDays(3), Friday], line.Days);
        Assert.Equal(24, line.Planned);

        // Begun on the Thursday: two days. Ended on the Thursday: the days before it.
        Assert.Equal([Monday.AddDays(3), Friday], PlanWeeks.Line(GymPlan(Monday.AddDays(3)), Monday, [], Friday, Numbers)!.Days);
        var ended = GymPlan() with { EndedOn = Monday.AddDays(3) };
        Assert.Equal([Monday, Monday.AddDays(1)], PlanWeeks.Line(ended, Monday, [], Friday, Numbers)!.Days);

        // A week before it began, or after it ended with nothing done, has no line; nor does next week.
        Assert.Null(PlanWeeks.Line(GymPlan(Monday), Monday.AddDays(-7), [], Friday, Numbers));
        Assert.Null(PlanWeeks.Line(GymPlan() with { EndedOn = Monday }, Monday, [], Friday, Numbers));
        Assert.Null(PlanWeeks.Line(GymPlan(), Monday.AddDays(7), [], Friday, Numbers));
    }

    [Fact]
    public void A_past_week_reads_the_plan_as_it_was_then()
    {
        // Three days a week until this Monday, when it moved to four.
        var then = new PlanWeekVersion(1, Monday.AddDays(-14), Content([0, 2, 4], Gym));
        var now = new PlanWeekVersion(2, Monday, Content([0, 1, 3, 4], Gym));
        var plan = GymPlan(Monday.AddDays(-14), versions: [then, now]);

        Assert.Equal(3, PlanWeeks.Line(plan, Monday.AddDays(-7), [], Friday, Numbers)!.Days.Count);
        Assert.Equal(4, PlanWeeks.Line(plan, Monday, [], Friday, Numbers)!.Days.Count);
    }

    [Fact]
    public void A_week_after_your_own_plan_drops_the_workout_done_last_plans_the_places_after_it()
    {
        // Four weeks of four, the last one lighter, then three days a week without Lower B, done last.
        var four = Content([0, 1, 3, 4], Gym, blockWeeks: 4);
        var three = Content([0, 2, 4], [.. Gym.Take(3)], blockWeeks: 4) with { PastDays = [new(16, 4)], TurnOrder = [.. Gym.Select(item => item.Id)] };
        var plan = GymPlan(Monday.AddDays(-28)) with
        {
            Current = three,
            Versions = [new(1, Monday.AddDays(-28), four), new(2, Monday, three)],
        };
        var before = Enumerable.Range(0, 16)
            .Select(place => new PlanWeekSession(plan.Id, Monday.AddDays(-28 + place / 4 * 7 + four.Weekdays[place % 4]), WorkoutStatuses.Done, null, Gym[place % 4].Id, place, 1, place / 4 + 1, 1, 12, 3300))
            .ToList();

        var line = PlanWeeks.Line(plan, Monday, before, Monday, Numbers)!;

        // The new block's first week plans every set.
        Assert.Equal((3, 36), (line.Days.Count, line.Planned));
    }

    [Fact]
    public void The_days_left_plan_the_workouts_whose_turn_they_are()
    {
        // Four done, then three days a week without D: A is at place 4, so B and C are the ones left.
        PlanWorkout[] workouts = [Workout("A", 55, Lift("a", 12)), Workout("B", 55, Lift("b")), Workout("C", 55, Lift("c"))];
        var plan = GymPlan() with { Current = Content([0, 2, 4], workouts) with { PastDays = [new(4, 4)], TurnOrder = [.. workouts.Select(item => item.Id), Guid.NewGuid()] } };
        var done = new PlanWeekSession(plan.Id, Monday, WorkoutStatuses.Done, null, workouts[0].Id, 4, 1, 2, null, 12, 3300);

        Assert.Equal(18, PlanWeeks.Line(plan, Monday, [done], Monday, Numbers)!.Planned);

        // B done in A's turn: A comes in B's, then C.
        var swapped = done with { WorkoutId = workouts[1].Id, TurnId = workouts[0].Id, Sets = 3 };
        Assert.Equal(18, PlanWeeks.Line(plan, Monday, [swapped], Monday, Numbers)!.Planned);
    }

    [Fact]
    public void A_swap_from_before_an_edit_counts_as_it_did_then()
    {
        // A and C swapped, both done, then C and D dropped: A is next, then B and A again.
        PlanWorkout[] workouts = [Workout("A", 55, Lift("a", 12)), Workout("B", 55, Lift("b")), Workout("C", 55, Lift("c")), Workout("D", 55, Lift("d"))];
        var four = Content([0, 2, 4], workouts);
        var two = Content([0, 2, 4], [.. workouts.Take(2)]) with { TurnOrder = [workouts[2].Id, workouts[3].Id, workouts[0].Id, workouts[1].Id] };
        var plan = GymPlan(Monday.AddDays(-7)) with { Current = two, Versions = [new(1, Monday.AddDays(-7), four), new(2, Monday, two)] };
        PlanWeekSession Was(int place, int workout, int turn) =>
            new(plan.Id, Monday.AddDays(-7 + 2 * place), WorkoutStatuses.Done, null, workouts[workout].Id, place, 1, 1, 1, 3, 3300, TurnId: turn == workout ? null : workouts[turn].Id);

        Assert.Equal(27, PlanWeeks.Line(plan, Monday, [Was(0, 2, 0), Was(1, 1, 1), Was(2, 0, 2)], Monday, Numbers)!.Planned);
    }

    [Fact]
    public void Weeks_list_the_main_plan_first_then_by_kind()
    {
        var mobility = new PlanWeekPlan(Guid.NewGuid(), PlanKinds.Mobility, false, Monday, null, Content([0, 2, 4], [Workout("Hips", 15)], PlanLogs.Session, split: Splits.Custom));
        var cardio = new PlanWeekPlan(Guid.NewGuid(), PlanKinds.Cardio, true, Monday, null, Content([1, 3], [Workout("Run", 40)], split: Splits.Custom));
        var gym = GymPlan(Monday);

        var weeks = PlanWeeks.Of([Monday.AddDays(-7), Monday], [mobility, gym, cardio], [], Friday, Numbers);

        Assert.False(weeks.ContainsKey(Monday.AddDays(-7)));
        Assert.Equal([cardio.Id, gym.Id, mobility.Id], weeks[Monday].Select(line => line.PlanId));
        Assert.True(weeks[Monday][0].Main);
        // A Mobility plan logging just the session counts minutes: 15 a day.
        Assert.Equal((PlanWeekUnits.Minutes, 45), (weeks[Monday][2].Unit, weeks[Monday][2].Planned));
    }

    [Fact]
    public void A_workout_counts_start_to_end_else_its_timed_sets()
    {
        var start = new DateTimeOffset(2026, 12, 14, 7, 0, 0, TimeSpan.Zero);
        Assert.Equal(1800, PlanWeeks.SecondsOf(start, start.AddMinutes(30), 600));
        Assert.Equal(600, PlanWeeks.SecondsOf(start, null, 600));
        Assert.Equal(600, PlanWeeks.SecondsOf(start, start, 600));
    }
}

/// <summary>The plan lines on <c>GET /api/workouts/numbers</c> and <c>/weeks</c>, worked out from what was saved.</summary>
[Collection(ApiCollection.Name)]
public sealed class PlanWeeksEndpointTests(ApiFactory factory)
{
    private static readonly DateOnly Monday = new(2026, 12, 14);

    private void At(DateOnly day, int hour = 8) =>
        factory.Clock.UtcNow = new DateTimeOffset(day.ToDateTime(new TimeOnly(hour, 0)), TimeSpan.Zero);

    private static async Task Save(HttpClient client, object body)
    {
        var response = await client.PutAsJsonAsync($"/api/workouts/{Guid.NewGuid()}", body);
        Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
    }

    private static JsonElement LineOf(JsonElement week, Guid plan) =>
        week.GetProperty("plans").EnumerateArray().Single(line => line.GetProperty("planId").GetGuid() == plan);

    [Fact]
    public async Task Each_week_carries_every_plans_planned_and_done()
    {
        At(Monday.AddDays(-7));
        var client = factory.AsUser(TestData.NewUser("plan-weeks"));
        var made = await (await client.PutAsJsonAsync("/api/plan", new
        {
            goal = "muscle",
            weekdays = new[] { 0, 1, 3, 4 },
            minutes = 60,
            experience = "some",
            equipment = new[] { "gym" },
            goEasy = Array.Empty<string>(),
            timeZone = "UTC",
        })).Content.ReadFromJsonAsync<JsonElement>();
        var gym = made.GetProperty("id").GetGuid();
        var workouts = made.GetProperty("workouts").EnumerateArray().ToList();
        var cardioMade = await client.PutAsJsonAsync("/api/plan", new
        {
            kind = "cardio",
            name = "Running",
            weekdays = new[] { 1, 3, 6 },
            log = "sets",
            workouts = new[] { new { name = "Easy run", minutes = 40 }, new { name = "Intervals", minutes = 45 }, new { name = "Long run", minutes = 60 } },
            add = true,
            timeZone = "UTC",
        });
        Assert.True(cardioMade.IsSuccessStatusCode, await cardioMade.Content.ReadAsStringAsync());
        var cardio = await cardioMade.Content.ReadFromJsonAsync<JsonElement>();
        var runs = cardio.GetProperty("workouts").EnumerateArray().ToList();

        // This week (to Friday): Mon and Tue's lifting, every set ticked but two on Tuesday; Tue's run (40 min); a
        // free run on Wednesday (25 min) linked to the running plan as extra; a free workout counted for no plan.
        At(Monday.AddDays(4), 18);
        object Lifting(int place, DateOnly day, int skip) => new
        {
            date = day,
            timeZone = "UTC",
            status = "done",
            planWorkoutId = workouts[place % workouts.Count].GetProperty("id").GetGuid(),
            sequencePosition = place,
            sets = workouts[place % workouts.Count].GetProperty("exercises").EnumerateArray()
                .SelectMany(exercise => Enumerable.Range(0, exercise.GetProperty("sets").GetInt32()).Select(_ => exercise.GetProperty("exerciseId").GetString()!))
                .Select((exerciseId, index) => (object)new { exerciseId, block = 0, type = "working", kg = 50, reps = 8, rir = 2, doneAt = index < skip ? (DateTimeOffset?)null : DateTimeOffset.UtcNow })
                .ToArray(),
        };
        await Save(client, Lifting(0, Monday, 0));
        await Save(client, Lifting(1, Monday.AddDays(1), 2));
        var morning = new DateTimeOffset(Monday.AddDays(1).ToDateTime(new TimeOnly(7, 0)), TimeSpan.Zero);
        await Save(client, new { date = Monday.AddDays(1), timeZone = "UTC", status = "done", planWorkoutId = runs[0].GetProperty("id").GetGuid(), sequencePosition = 0, startedAt = morning, endedAt = morning.AddMinutes(40) });
        await Save(client, new { date = Monday.AddDays(2), timeZone = "UTC", status = "done", planLink = PlanLinks.Extra, planId = cardio.GetProperty("id").GetGuid(), startedAt = morning.AddDays(1), endedAt = morning.AddDays(1).AddMinutes(25) });
        await Save(client, new { date = Monday.AddDays(2), timeZone = "UTC", status = "done", planLink = PlanLinks.None });

        var numbers = await client.GetFromJsonAsync<JsonElement>("/api/workouts/numbers?range=30d");
        var week = numbers.GetProperty("weeks").EnumerateArray().Single(item => item.GetProperty("start").GetString() == "2026-12-14");
        var lifting = LineOf(week, gym);
        int SetsAt(int place) => workouts[place % workouts.Count].GetProperty("exercises").EnumerateArray().Sum(exercise => exercise.GetProperty("sets").GetInt32());
        var plannedSets = Enumerable.Range(0, 4).Sum(SetsAt);
        var doneSets = SetsAt(0) + SetsAt(1) - 2;
        Assert.Equal(
            ("gym", "sets", 4, 2, 0, plannedSets, (decimal)doneSets),
            (lifting.GetProperty("kind").GetString(), lifting.GetProperty("unit").GetString(), lifting.GetProperty("days").GetArrayLength(),
                lifting.GetProperty("done").GetInt32(), lifting.GetProperty("extra").GetInt32(), lifting.GetProperty("planned").GetInt32(), lifting.GetProperty("amount").GetDecimal()));
        var running = LineOf(week, cardio.GetProperty("id").GetGuid());
        Assert.Equal(
            ("Running", "min", 3, 1, 1, 145, 65m),
            (running.GetProperty("name").GetString(), running.GetProperty("unit").GetString(), running.GetProperty("days").GetArrayLength(),
                running.GetProperty("done").GetInt32(), running.GetProperty("extra").GetInt32(), running.GetProperty("planned").GetInt32(), running.GetProperty("amount").GetDecimal()));

        // Last week the plans had begun on the Monday: their days to then; none of them done.
        var last = numbers.GetProperty("weeks").EnumerateArray().Single(item => item.GetProperty("start").GetString() == "2026-12-07");
        Assert.Equal((4, 0), (LineOf(last, gym).GetProperty("days").GetArrayLength(), LineOf(last, gym).GetProperty("done").GetInt32()));
        // Before the plans, a week has no lines at all.
        var before = numbers.GetProperty("weeks").EnumerateArray().Single(item => item.GetProperty("start").GetString() == "2026-11-30");
        Assert.False(before.TryGetProperty("plans", out _));

        // The week endpoint carries the same lines.
        var weeks = await client.GetFromJsonAsync<JsonElement>("/api/workouts/weeks?range=7d");
        var thisWeek = weeks.GetProperty("weeks").EnumerateArray().Last();
        Assert.Equal(LineOf(week, gym).GetRawText(), LineOf(thisWeek, gym).GetRawText());

        // Someone else sees none of it.
        var other = factory.AsUser(TestData.NewUser("plan-weeks-other"));
        var theirs = await other.GetFromJsonAsync<JsonElement>("/api/workouts/numbers?range=30d");
        Assert.All(theirs.GetProperty("weeks").EnumerateArray(), item => Assert.False(item.TryGetProperty("plans", out _)));
    }
}
