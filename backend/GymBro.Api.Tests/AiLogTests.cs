using GymBro.Api.Ai;

namespace GymBro.Api.Tests;

public class AiLogTests
{
    private static readonly DateOnly Today = new(2026, 12, 29);

    [Fact]
    public void Nothing_logged_is_nothing_to_say() => Assert.Null(AiLog.Logged([], Today));

    [Fact]
    public void Today_counts_once_it_has_something()
    {
        var without = AiLog.Logged(Days(27, 28), Today)!;
        Assert.Equal((2, 2, null), (without.DaysLogged, without.OfDays, without.LongestGap));
        var with = AiLog.Logged(Days(27, 28, 29), Today)!;
        Assert.Equal((3, 3, null), (with.DaysLogged, with.OfDays, with.LongestGap));
        Assert.Equal((1, 1), (AiLog.Logged(Days(29), Today)!.DaysLogged, AiLog.Logged(Days(29), Today)!.OfDays));
    }

    [Fact]
    public void The_longest_gap_can_be_between_two_days_or_still_running()
    {
        Assert.Equal(new AiGap(new(2026, 12, 11), new(2026, 12, 19), 9), AiLog.Logged(Days(10, 20, 25), Today)!.LongestGap);
        Assert.Equal(new AiGap(new(2026, 12, 13), new(2026, 12, 28), 16), AiLog.Logged(Days(10, 12), Today)!.LongestGap);
    }

    [Fact]
    public void The_last_28_days_end_with_the_last_day_that_counts()
    {
        var everyDay = Enumerable.Range(1, 40).Select(ago => Today.AddDays(-ago)).ToList();
        Assert.Equal(28, AiLog.Logged(everyDay, Today)!.Last28Days);
        Assert.Equal(28, AiLog.Logged([Today, .. everyDay], Today)!.Last28Days);
        Assert.Equal(0, AiLog.Logged([Today.AddDays(-29)], Today)!.Last28Days);
        Assert.Equal(1, AiLog.Logged([Today.AddDays(-28)], Today)!.Last28Days);
    }

    private static IEnumerable<DateOnly> Days(params int[] december) => december.Select(day => new DateOnly(2026, 12, day));
}
