using GymBro.Api.Training;

namespace GymBro.Api.Tests;

/// <summary>What only running the app's rules on the server can get wrong (docs/training.md → The app's rules on the server).</summary>
[Collection(AloneCollection.Name)]
public sealed class AppRulesTests
{
    [Fact]
    public void Five_years_of_30_lifts_a_week_stay_within_the_limits()
    {
        var today = new DateOnly(2026, 12, 29);
        var weeks = Enumerable.Range(0, 5 * 52).Reverse().Select(ago => today.AddDays(-7 * ago)).ToList();
        var lifts = Enumerable.Range(0, 30)
            .Select(lift => new CardLift($"lift-{lift}", false, [.. weeks.Select((day, week) => new LiftPoint(day.AddDays(-lift % 4), 100 + week, 3, 90 + week, 5, 2, null))]))
            .ToList();
        var numbers = new CardNumbers(
            "all", weeks[0].AddDays(-3), today, null, null, [], new WeeksRun("free", 0, 0, 0, 0), lifts,
            new Dictionary<string, string>(), [], [], null, [], [], new Dictionary<string, LiftMuscles>(), [], null);

        var strength = AppRules.Strength(new StrengthFacts(numbers, [], [], [], []));

        Assert.Equal(30, strength.Lifts.Count);
        Assert.All(strength.Lifts, lift => Assert.Equal(LiftReads.Up, lift.Kind));
    }
}

/// <summary>Runs last, with no test beside it: a rule's time limit also counts its waiting for a busy machine.</summary>
[CollectionDefinition(Name, DisableParallelization = true)]
public sealed class AloneCollection
{
    public const string Name = "alone";
}
