using ModelContextProtocol;

namespace GymBro.Api.Ai;

/// <summary>What can be asked about.</summary>
public sealed record AiTopics(IReadOnlyList<string> Topics);

/// <summary>How one part of Gym Bro works, in hints. What doesn't fit a topic is left out.</summary>
public sealed record AiTopic(string Topic)
{
    public string? WhatItIs { get; init; }

    public string? GoesIn { get; init; }

    public string? MovesIt { get; init; }

    public string? DoesntCount { get; init; }

    public string? Surer { get; init; }

    public string? OnACut { get; init; }

    public string? UsedFor { get; init; }

    public string? WhoDecides { get; init; }

    public string? InTheApp { get; init; }

    public IReadOnlyList<string>? Kept { get; init; }

    public IReadOnlyList<string>? NotKept { get; init; }

    public string? AboutAis { get; init; }

    /// <summary>Set on every topic that has numbers behind it.</summary>
    public string? Exact { get; init; }
}

/// <summary>
/// How Gym Bro works things out, for a connected AI to explain (README → Connected AIs). Hints only: what goes in, what
/// moves it, what doesn't count and what it's for. Never a percentage, a limit, a window or a step, because a coach may
/// have formulas of their own. The app's own (i) texts say more, so don't copy from them.
/// </summary>
public static class AiHow
{
    /// <summary>Every topic's name, for the tool's description. <see cref="All"/> has the same ones in the same order.</summary>
    public const string Topics = "plans and blocks, weights to try, life events, races, several plans at once, stuck lifts, muscles left behind, records and estimated max, weight trend, targets and burn, steep cuts, month recap, what is stored, what an AI may do";

    private const string NotShared = "Gym Bro doesn't share the exact formula or its numbers. Say so if asked, and don't guess them.";

    private static readonly IReadOnlyList<AiTopic> All =
    [
        new("plans and blocks")
        {
            WhatItIs = "A plan is a list of workouts that come in turn, not on fixed days, so a missed day only moves them on. A Gym or Hybrid plan runs in blocks of weeks: the effort steps up through a block, and a lighter week ends it unless the person switched that off. Cardio and Mobility plans have no blocks.",
            GoesIn = "The goal, the days and the minutes they have, their experience, their equipment, joints to go easy on, and the muscles they want to grow first.",
            MovesIt = "Muscles to grow first usually get more sets as a block goes on, as far as the workout's time allows, and other exercises give some up. After a block, its review says how the main lifts went and gives one tip at most.",
            OnACut = "Those extra sets hold instead of going up, unless the person switched that off, and in a review keeping strength counts as doing well.",
            WhoDecides = "The person. The app suggests, and they confirm in Train. Every save is kept as a version, and a past plan can be used again.",
            InTheApp = "Train.",
            Exact = NotShared,
        },
        new("weights to try")
        {
            WhatItIs = "The weight and reps the app suggests for each set. Fixed rules work it out, not an AI.",
            GoesIn = "What was done last time (the weight, the reps and the reps in reserve) next to what the plan asks for now.",
            MovesIt = "More reps first, then a little more weight once every set got there with enough left. It goes down when they keep falling well short, and after a long break, from which it climbs back. A move without weight goes up in reps, a hold in time.",
            DoesntCount = "Warm-ups. A workout the app made lighter either: its fewer reps were asked for, so the next weight goes by the last normal ones, and can be above what was lifted last.",
            WhoDecides = "The person. What they really do is what the next suggestion starts from.",
            InTheApp = "On each exercise while they train. get_next_workout gives the same.",
            Exact = NotShared,
        },
        new("life events")
        {
            WhatItIs = "Times the person tells the app about: away, not 100%, sore or hurt, busy, or a race. They belong to the person, so every plan in use follows them, and there can be several at once.",
            MovesIt = "Away: the plans wait, or go on with the equipment that's there. Not 100%: fewer and easier sets at the same weights, or rest. Sore or hurt: other exercises for a while. Busy: shorter workouts, or fewer days.",
            DoesntCount = "A day the plans wait isn't a missed one, and an easier workout still counts as done.",
            UsedFor = "The plan itself stays as it was, and comes back by itself when the event is over, unless they choose to go easy for good on what hurts.",
            WhoDecides = "The person. They add, change and end an event in Train, under Life happens.",
            InTheApp = "Train.",
            Exact = NotShared,
        },
        new("races")
        {
            WhatItIs = "A race the person entered, with its date and what kind of race it is. The plans make room for it.",
            MovesIt = "Runs get shorter step by step up to the race, at the same pace. Lifting is lighter shortly before the race, at the same weights. Heavy legs are left out close to the race, before and after. Right before it runs are easy and lifting waits. Right after it every plan but Mobility waits, then runs stay easy for a while. A longer race gets a longer spell of shorter runs, more days without heavy legs and more easy days.",
            DoesntCount = "A workout left out for the race isn't a missed one.",
            WhoDecides = "The person enters the race and its date. Its days are shown before they save.",
            InTheApp = "Train, under Life happens.",
            Exact = NotShared,
        },
        new("several plans at once")
        {
            WhatItIs = "Plans of different kinds can run side by side, each in its own order and on its own days. One is the main plan: the first one started, unless the person picks another.",
            GoesIn = "Which workouts are heavy on the legs, which runs are the hard ones, and the sets a week each muscle gets from all the plans together.",
            MovesIt = "The app points out heavy legs too close to a hard run, and hard days too close to each other. When a muscle gets more sets than the aim from all the plans together, the plan that isn't main gives some up while both run.",
            DoesntCount = "Easy runs, mobility and upper-body days don't clash with anything.",
            WhoDecides = "The person. For a clash the app offers another day, a swap or lighter legs, and they can keep both.",
            InTheApp = "Train.",
            Exact = NotShared,
        },
        new("stuck lifts")
        {
            WhatItIs = "Whether a lift is going up, flat or going down.",
            GoesIn = "A lift's best sets, workout by workout: the weight, the reps and the reps in reserve.",
            MovesIt = "It's called flat when it hasn't really risen for a good while of steady training, and going down when it also fell by more than the usual ups and downs. One bad day is never enough.",
            DoesntCount = "Light weeks. After a long break it starts again from the first workout back.",
            OnACut = "Keeping strength counts as doing well.",
            UsedFor = "Offering one change to try for a few weeks: another set, other reps, another exercise, or something easier. More sets or other reps then wait for them to keep it or go back. Another exercise goes back by itself, and an easier spell just ends.",
            WhoDecides = "The person. A change starts only when they confirm it in the app.",
            InTheApp = "The lift's page, and Progress under Strength. get_strength gives the same.",
            Exact = NotShared,
        },
        new("muscles left behind")
        {
            WhatItIs = "Muscles that get clearly less work than the aim and than the person's other muscles.",
            GoesIn = "The sets each muscle got in the recent whole weeks. An exercise counts most for the muscles it's mainly for, and less for those it only helps.",
            MovesIt = "It takes most of those weeks, not one. Chest is also compared with back, and quads with hamstrings.",
            DoesntCount = "Warm-ups, breaks and days away. Small muscles that other lifts work anyway aren't called left behind.",
            UsedFor = "One suggestion: the muscle to grow first in the next plan or block.",
            WhoDecides = "The person. It's information, not a mistake they made.",
            InTheApp = "Progress, under Strength. get_strength gives the same.",
            Exact = NotShared,
        },
        new("records and estimated max")
        {
            WhatItIs = "The estimated max is the most they could likely lift once, worked out from a normal set. Records are the bests: heaviest weight, estimated max and most reps, or the time, distance or pace of a hold or a run.",
            GoesIn = "A set's weight, its reps and the reps in reserve.",
            Surer = "The fewer the reps, and the closer to the limit the set was.",
            DoesntCount = "Warm-ups and drop sets. The first time on an exercise is where it starts, not a record, and matching a best isn't one either.",
            UsedFor = "Comparing sets with different weights and reps, and following strength over time.",
            InTheApp = "The exercise's page, and Progress under Strength.",
            Exact = NotShared,
        },
        new("weight trend")
        {
            WhatItIs = "The weight without the daily ups and downs of water, salt and food.",
            GoesIn = "Every weigh-in, the newest counting most.",
            MovesIt = "Slowly. One odd morning barely shows. Several days the same way do. After a long time without a weigh-in it starts again.",
            Surer = "The more often the person weighs in. The plus or minus says how sure it is.",
            UsedFor = "Targets follow the trend, not the last number on the scale. The burn is measured from weigh-ins over time, never from one.",
            InTheApp = "Home, and Progress under Body.",
            Exact = NotShared,
        },
        new("targets and burn")
        {
            WhatItIs = "The burn is the energy a day uses. The calorie target is the burn, less for losing and more for gaining, by the pace they chose. Protein follows their weight, fat is a share they pick, and carbs take the rest.",
            GoesIn = "It starts from an estimate: age, height, weight, sex and activity. Later it's measured from the food they logged against what their weight did.",
            MovesIt = "A recalculation moves it in small careful steps, so one strange week can't throw it off. It never goes below what the body uses at rest.",
            Surer = "More weigh-ins and more days with all the food logged. Days with nothing logged and very big days make it less sure.",
            WhoDecides = "The person. They tap Recalculate and see what changes before they save it.",
            InTheApp = "Profile.",
            Exact = NotShared,
        },
        new("steep cuts")
        {
            WhatItIs = "A warning that they eat so far under their burn that it gets hard to build muscle.",
            GoesIn = "What they really ate over the last weeks against their burn, as a share of it. While too little is logged, what's planned.",
            DoesntCount = "Days with little or nothing logged, and days that aren't over.",
            Surer = "It speaks up only when they train regularly and the burn is known well enough.",
            WhoDecides = "The person. It never changes a target by itself, and once they choose to keep the pace it leaves them alone.",
            InTheApp = "Home, in the Strength card, and Profile.",
            Exact = NotShared,
        },
        new("month recap")
        {
            WhatItIs = "A finished month next to the months before: weight, food, strength, workouts and records.",
            GoesIn = "What was logged in the month, as things stood on its last day.",
            DoesntCount = "Days without food aren't in the averages.",
            Surer = "The more of the month is logged. After a long break, or with few weigh-ins, it says so instead of giving a number.",
            InTheApp = "Home in the first days of a month, and Progress.",
            Exact = NotShared,
        },
        new("what is stored")
        {
            Kept =
            [
                "their name and email, from signing in",
                "their profile, goal and targets",
                "food, and the foods, recipes and usual amounts they made",
                "what they typed or pasted to describe a meal or a workout, or to import a recipe, not the photos",
                "weigh-ins",
                "workouts and plans",
                "life events and notes",
                "settings and reminders",
            ],
            NotKept = [.. AiLog.NotInGymBro, "body measurements", "what they ask an AI connected here, or what it answers"],
            AboutAis = "Which tool an AI used, when, and the days it looked at. The person sees that list in Settings. The latest plans it drafted, and meals and weigh-ins it put together, are kept too, so that they can be saved, logged or taken back.",
            WhoDecides = "The person. They can export most of it: food, weigh-ins, targets, workouts and the plans in use now. They can delete their training or their food log. What they typed to describe a meal or a workout stays.",
            InTheApp = "Settings, under Your data.",
        },
        new("what an AI may do")
        {
            WhatItIs = "Read, and where the person switched that on, draft a plan, or put a meal or a weigh-in together. It counts only when they say so, and they can take it back. A weigh-in takes the place of the one that day had, if it had one. Apart from that an AI can't log anything, or change or delete what they logged themselves. The person does that in the app.",
            AboutAis = "The person chooses what each AI may do: see food and weight, see training, see notes and life events, prepare plans, and prepare meals and weigh-ins. Notes, plans, and meals and weigh-ins are off until they turn them on. `leftOut` in an answer names what's switched off.",
            UsedFor = "Talking about what's in the log, thinking about what to do next, a new plan too, and logging a meal or a weigh-in by talking about it.",
            WhoDecides = "The person. They can switch any of it off, or disconnect the AI, at any time.",
            InTheApp = "Settings, Your data, Connected AIs.",
        },
    ];

    /// <summary>The topic asked about, or all of their names. A few words are enough when they fit only one.</summary>
    public static object Read(string? topic)
    {
        var asked = topic?.Trim() ?? "";
        if (asked.Length == 0)
        {
            return new AiTopics([.. All.Select(item => item.Topic)]);
        }

        var fits = All.Where(item => item.Topic.Contains(asked, StringComparison.OrdinalIgnoreCase)).ToList();
        return fits.Count == 1
            ? fits[0]
            : throw new McpException($"There's no one topic called \"{asked}\". Ask for one of these: {Topics}.");
    }
}
