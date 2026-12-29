namespace GymBro.Api.Ai;

/// <summary>Every number behind connected AIs (README → Connected AIs) in one place.</summary>
public static class AiLimits
{
    /// <summary>How long a key works.</summary>
    public const int KeyDays = 90;

    /// <summary>How many AIs a person can have at once, ended keys included.</summary>
    public const int Connections = 5;

    /// <summary>How many of a connection's latest calls are kept.</summary>
    public const int CallsKept = 200;

    public const int CallsPerMinute = 120;

    /// <summary>The most days one question can cover, by how much each day says.</summary>
    public const int FoodDays = 92;

    /// <summary>How far back a week can be. Reading one works through every week since.</summary>
    public const int WeeksBack = 104;

    public const int EachFoodDays = 7;

    public const int WeightDays = 366;

    public const int WorkoutDays = 92;

    public const int SetDays = 31;
}
