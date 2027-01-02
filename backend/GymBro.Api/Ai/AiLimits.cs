namespace GymBro.Api.Ai;

/// <summary>Every number behind connected AIs (README → Connected AIs) in one place.</summary>
public static class AiLimits
{
    /// <summary>How long a key works.</summary>
    public const int KeyDays = 90;

    /// <summary>How long a connection made by signing in lasts without being used.</summary>
    public const int SignedInDays = 90;

    /// <summary>How long the Allow page can stay open.</summary>
    public const int AllowMinutes = 10;

    /// <summary>How long the app has to pick up what was allowed. It does so within the second.</summary>
    public const int CodeSeconds = 60;

    /// <summary>How long an app that signed in can ask before it has to renew.</summary>
    public const int AccessMinutes = 60;

    /// <summary>
    /// How long a refresh token still works after it was swapped, for an answer that got lost or two renewals at
    /// once. Later than that, someone else may have it, and the connection ends.
    /// </summary>
    public const int RefreshAgainSeconds = 60;

    /// <summary>How many times a minute one address may ask for tokens.</summary>
    public const int TokensPerMinute = 60;

    /// <summary>How many keys that haven't just worked one address may try a minute.</summary>
    public const int KeysPerMinute = 60;

    /// <summary>How many AIs a person can have at once, ended keys included.</summary>
    public const int Connections = 5;

    /// <summary>How many of a connection's latest calls are kept.</summary>
    public const int CallsKept = 200;

    /// <summary>How many of a connection's latest plan drafts are kept, of its swaps for a running plan, and of its meals and its weigh-ins that aren't logged. Saved plans and swaps stay, for Undo.</summary>
    public const int DraftsKept = 20;

    /// <summary>How many exercises can be swapped in one draft, or in one change to a running plan.</summary>
    public const int SwapsAtOnce = 20;

    /// <summary>How many foods can be looked for at once, and how many of those found are shown for each, with how many of their units.</summary>
    public const int SearchesAtOnce = 12;

    public const int MatchesShown = 5;

    public const int UnitsShown = 8;

    /// <summary>How many foods one meal can have.</summary>
    public const int FoodsInMeal = 20;

    /// <summary>How many of a connection's latest logged meals are kept, for Undo and corrections, and of its weigh-ins. Those not logged are kept as drafts are.</summary>
    public const int LoggedKept = 200;

    /// <summary>A food logged this near in time is likely the one being logged again.</summary>
    public const int SameMealMinutes = 90;

    /// <summary>Foods' names up to this long in all fit in a sentence on a card, in the room the card keeps for its words.</summary>
    public const int NamesInSentence = 30;

    /// <summary>A longer name is cut in a question that an app puts to the person: with a full meal of them it still fits in the 4,000 characters Claude shows.</summary>
    public const int NameInQuestion = 60;

    public const int CallsPerMinute = 120;

    /// <summary>How many of one person's calls are answered at once, and how many more may wait. An AI asks a few together.</summary>
    public const int CallsAtOnce = 2;

    public const int CallsWaiting = 10;

    /// <summary>How many answers about strength are worked out at once, over everyone. It's the one answer that keeps a processor busy.</summary>
    public const int StrengthAtOnce = 2;

    /// <summary>The most days one question can cover, by how much each day says.</summary>
    public const int FoodDays = 92;

    /// <summary>How far back a week can be. Reading one works through every week since.</summary>
    public const int WeeksBack = 104;

    public const int EachFoodDays = 7;

    public const int WeightDays = 366;

    public const int WorkoutDays = 92;

    public const int SetDays = 31;

    /// <summary>How far back the next workout is worked out from, as far as the app itself looks.</summary>
    public const int PastWorkoutDays = 365;

    /// <summary>The weeks one lift's answer lists, of those it was done in.</summary>
    public const int LiftWeeks = 10;

    /// <summary>The latest days counted on their own in what's in the log. Its `last28Days` is named after it.</summary>
    public const int LatestDays = 28;
}
