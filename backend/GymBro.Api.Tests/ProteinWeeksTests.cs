using GymBro.Api.Training;

namespace GymBro.Api.Tests;

/// <summary>A week's protein on the Training card (docs/training.md → Training card pages).</summary>
public sealed class ProteinWeeksTests
{
    private static readonly TrainingNumbers Numbers = TrainingNumbers.Current;

    // A week of the card's, and the one before.
    private static readonly DateOnly Week = Numbers.WeekStart(new DateOnly(2026, 11, 11));
    private static readonly DateOnly Before = Week.AddDays(-7);

    private static readonly (DateOnly, int, int)[] Targets = [(Before.AddDays(-30), 2000, 150)];

    private static (DateOnly, decimal, decimal) Eaten(DateOnly date, decimal protein, decimal kcal = 2000) => (date, kcal, protein);

    private static IReadOnlyDictionary<DateOnly, WeekProtein> Of(
        IReadOnlyList<(DateOnly, decimal, decimal)> food,
        DateOnly today,
        IReadOnlyList<(DateOnly, int, int)>? targets = null,
        Func<DateOnly, BodyWeight?>? weightOn = null) =>
        ProteinWeeks.Of(food, targets ?? Targets, weightOn ?? (_ => null), [Before, Week], today, Numbers);

    private static IEnumerable<string> States(WeekProtein week) => week.Days.Select(day => day.State);

    [Fact]
    public void A_day_is_reached_at_90_percent_and_counts_from_half_its_calories()
    {
        var week = Of(
            [
                Eaten(Before, 135),
                Eaten(Before.AddDays(1), 134.9m),
                Eaten(Before.AddDays(2), 100, kcal: 1000),
                Eaten(Before.AddDays(3), 80, kcal: 999),
                Eaten(Before.AddDays(5), 200),
            ],
            today: Week.AddDays(2))[Before];

        Assert.Equal(["hit", "short", "short", "none", "none", "hit", "none"], States(week));
        // What was logged shows on a day too little was logged too.
        Assert.Equal([135, 135, 100, 80, null, 200, null], week.Days.Select(day => day.Grams));
        Assert.Equal(4, week.Counted);
        // (135 + 134.9 + 100 + 200) / 4, the day under half left alone.
        Assert.Equal(142, week.Grams);
    }

    [Fact]
    public void Today_never_counts_even_on_the_weeks_last_day_and_later_days_are_coming()
    {
        var sunday = Week.AddDays(6);
        var last = Of([Eaten(Week, 150), Eaten(sunday, 300)], today: sunday)[Week];
        Assert.Equal(new ProteinDay(300, ProteinStates.Today), last.Days[6]);
        Assert.Equal((150, 1), (last.Grams, last.Counted));

        // Food logged ahead stays out.
        var midweek = Of([Eaten(Week, 150), Eaten(Week.AddDays(3), 90)], today: Week.AddDays(1))[Week];
        Assert.Equal(["hit", "today", "coming", "coming", "coming", "coming", "coming"], States(midweek));
        Assert.Equal(new ProteinDay(null, ProteinStates.Coming), midweek.Days[3]);
    }

    [Fact]
    public void A_past_week_needs_four_counted_days_and_this_week_one()
    {
        var today = Week.AddDays(2);
        var three = Of([Eaten(Before, 150), Eaten(Before.AddDays(1), 150), Eaten(Before.AddDays(2), 150), Eaten(Week, 120)], today, weightOn: _ => new BodyWeight(80, 1));
        Assert.Equal((null, null, 3), (three[Before].Grams, three[Before].PerKg, three[Before].Counted));
        Assert.Equal((120, 1.5m, 1), (three[Week].Grams, three[Week].PerKg, three[Week].Counted));

        var four = Of([Eaten(Before, 150), Eaten(Before.AddDays(1), 150), Eaten(Before.AddDays(2), 150), Eaten(Before.AddDays(3), 110)], today);
        Assert.Equal((140, 4), (four[Before].Grams, four[Before].Counted));
        Assert.Equal((null, 0), (four[Week].Grams, four[Week].Counted));
    }

    [Fact]
    public void Each_day_is_held_to_its_own_target_and_the_week_shows_its_last()
    {
        var raised = Before.AddDays(2);
        var week = Of(
            [Eaten(Before, 140), Eaten(Before.AddDays(1), 140), Eaten(raised, 140), Eaten(raised.AddDays(1), 180, kcal: 1400)],
            today: Week,
            targets: [(Before, 2000, 150), (raised, 3000, 200)])[Before];

        // 140 reaches 150 but not 200, and 1400 kcal is half of 2000 but not of 3000.
        Assert.Equal(["hit", "hit", "short", "none"], States(week).Take(4));
        Assert.Equal(200, week.Target);

        // This week shows the target in force today, not one that starts later in the week.
        var now = Of([Eaten(Week, 140)], today: Week.AddDays(1), targets: [(Before, 2000, 150), (Week.AddDays(3), 2000, 200)])[Week];
        Assert.Equal(150, now.Target);
    }

    [Fact]
    public void Days_and_weeks_before_the_first_target_have_nothing_to_be_held_to()
    {
        var food = new[] { Eaten(Before, 150), Eaten(Week, 150), Eaten(Week.AddDays(1), 150) };
        var weeks = Of(food, today: Week.AddDays(3), targets: [(Week.AddDays(1), 2000, 150)]);

        Assert.Equal([Week], weeks.Keys);
        Assert.Equal(new ProteinDay(150, ProteinStates.None), weeks[Week].Days[0]);
        Assert.Equal(ProteinStates.Hit, weeks[Week].Days[1].State);
        Assert.Empty(Of(food, today: Week.AddDays(3), targets: []));
    }

    [Fact]
    public void Per_kg_is_over_the_counted_days_that_have_a_weight()
    {
        var food = new[] { Eaten(Week, 150), Eaten(Week.AddDays(1), 180), Eaten(Week.AddDays(2), 120) };
        BodyWeight? WeightOn(DateOnly day) =>
            day == Week ? new BodyWeight(80, 1) : day == Week.AddDays(1) ? new BodyWeight(81, 1) : day == Week.AddDays(3) ? new BodyWeight(120, 1) : null;

        // 150 g over 80.5 kg: the day without a weight and today's weight stay out.
        Assert.Equal(1.86m, Of(food, today: Week.AddDays(3), weightOn: WeightOn)[Week].PerKg);
        var none = Of(food, today: Week.AddDays(3))[Week];
        Assert.Equal((150, null), (none.Grams, none.PerKg));
    }

    [Fact]
    public void With_no_food_there_is_no_protein_to_show()
    {
        Assert.Empty(Of([], today: Week.AddDays(3)));
    }
}
