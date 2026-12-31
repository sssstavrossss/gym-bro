using System.Globalization;
using GymBro.Api.Data;
using GymBro.Api.Endpoints;
using GymBro.Api.Training;
using Microsoft.EntityFrameworkCore;
using ModelContextProtocol;

namespace GymBro.Api.Ai;

/// <summary>What the person said in the chat, as the AI passes it on. Null is something they didn't say.</summary>
public sealed record AiDraftAsk(
    IReadOnlyList<string> Days,
    IReadOnlyList<string> GoEasyOn,
    IReadOnlyList<string>? FineAgain = null,
    int? Minutes = null,
    string? Goal = null,
    string? Experience = null,
    IReadOnlyList<string>? Equipment = null,
    IReadOnlyList<string>? GrowFirst = null);

public sealed record AiDraftAnswer(
    string Name,
    string Kind,
    IReadOnlyList<string> Days,
    int WeeksInBlock,
    IReadOnlyList<string> Said,
    IReadOnlyList<string> FromGymBro,
    IReadOnlyList<AiDraftWorkout> Workouts,
    IReadOnlyList<AiDraftMuscle> SetsAWeek,
    IReadOnlyList<string> OnceMade,
    IReadOnlyList<string>? WorthKnowing,
    bool Saved,
    string ToUseIt,
    string Advice) : AiAnswer;

/// <summary>A workout as it is in the first week of the block. <paramref name="FirstOn"/> is null with no day for it in sight.</summary>
public sealed record AiDraftWorkout(string Name, DateOnly? FirstOn, int Minutes, int Sets, IReadOnlyList<AiPlanExercise> Exercises);

/// <summary>A muscle's sets a week in the draft. <see cref="Now"/> is the plan it takes over from, null without one.</summary>
public sealed record AiDraftMuscle(string Name, int? Now, int Draft);

/// <summary>What Gym Bro already has for a new plan: the goal of the plan running now, and Your training.</summary>
public sealed record AiKnown(string? Goal, TrainingSettings? Training);

/// <summary>
/// A plan drafted by talking, for a connected AI (README → Connected AIs). The app's own generator makes it from the
/// setup's answers: what the person said, and what Gym Bro has for the rest. Nothing is saved.
/// </summary>
public static class AiPlanDrafts
{
    public const string EasyLeftOut = "areas to go easy on";

    private const string ToUseIt = "Nothing is saved, so say so. To use it, the person makes the same plan in Gym Bro: Train, Add a plan, with these answers.";

    private const string StartOff = "Some of its first days aren't the usual ones. The reason is under notes and life events, which is switched off.";

    private const string Advice = "These are training suggestions, not medical advice. Anyone with a heart condition, or who gets chest pain or feels faint when they train, should check with a doctor first.";

    /// <summary>One thing the setup offers: its id there, and what a person calls it.</summary>
    private sealed record Choice(string Id, string Words);

    private static readonly IReadOnlyList<Choice> Goals =
        [new(PlanGoals.Muscle, "muscle"), new(PlanGoals.Strength, "strength"), new(PlanGoals.Fitness, "fitness"), new(PlanGoals.Hyrox, "Hyrox")];

    private static readonly IReadOnlyList<Choice> Levels =
        [new(Experience.New, "new to lifting"), new(Experience.Some, "some lifting experience"), new(Experience.Experienced, "experienced lifter")];

    private static readonly IReadOnlyList<Choice> Gear =
    [
        new(EquipmentPresets.Gym, "full gym"),
        new(EquipmentPresets.Home, "home gym"),
        new(EquipmentPresets.Dumbbells, "dumbbells"),
        new(EquipmentPresets.Kettlebells, "kettlebells"),
        new(EquipmentPresets.Bodyweight, "body weight"),
    ];

    private static readonly IReadOnlyList<Choice> Areas = [.. Joints.All.Select(joint => new Choice(joint, Words(joint)))];

    /// <summary>A muscle comes before the group of the same name: "back" is the back, not the back with the traps and the lower back.</summary>
    private static readonly IReadOnlyList<Choice> Picks =
    [
        .. TrainingNumbers.Current.Priorities.Muscles.Select(item => new Choice($"{PriorityKinds.Muscle}:{item.Id}", Words(item.Id))),
        .. TrainingNumbers.Current.Priorities.Groups.Select(item => new Choice($"{PriorityKinds.Group}:{item.Id}", Words(item.Id))),
        .. TrainingNumbers.Current.Priorities.Areas.Select(item => new Choice($"{PriorityKinds.Area}:{item.Id}", item.Id switch
        {
            "upper" => "upper body",
            "lower" => "lower body",
            "front" => "front of body",
            _ => "back of body",
        })),
    ];

    /// <summary>The words for what grows first, as the AI may pass them back.</summary>
    public static IReadOnlyList<string> GrowWords(IEnumerable<string>? picks) => [.. (picks ?? []).Select(pick => WordsOf(Picks, pick))];

    public static IReadOnlyList<string> GearWords(IEnumerable<string> equipment) => [.. equipment.Select(item => WordsOf(Gear, item))];

    public static IReadOnlyList<string> EasyWords(IEnumerable<string> joints) => [.. joints.Select(joint => WordsOf(Areas, joint))];

    /// <summary>Your training, or before it was ever saved the answers of the plan running now. <paramref name="active"/> is all of them.</summary>
    public static async Task<AiKnown> KnownAsync(AppDbContext db, string userId, IReadOnlyList<TrainingPlan> active, CancellationToken cancellationToken)
    {
        var plan = PlanKinds.Ordered(active).FirstOrDefault(row => !PlanKinds.Scratch(row.Kind));
        var profile = await db.Profiles.AsNoTracking().FirstOrDefaultAsync(row => row.UserId == userId, cancellationToken);
        return new AiKnown(
            plan?.Goal,
            (profile is null ? null : TrainingSettings.Of(profile)) ?? (plan is null ? null : TrainingSettings.From(PlanRules.AnswersOf(plan))));
    }

    public static async Task<AiDraftAnswer> MakeAsync(AppDbContext db, AiPerson person, AiDraftAsk ask, bool withNotes, CancellationToken cancellationToken)
    {
        var active = await db.TrainingPlans.AsNoTracking().Active().Where(row => row.UserId == person.UserId).ToListAsync(cancellationToken);
        var known = await KnownAsync(db, person.UserId, active, cancellationToken);
        var said = Said(ask);
        var answers = Answers(said, known);
        var workouts = PlanGenerator.Generate(answers, ExerciseCatalog.Current);
        var kind = PlanKinds.Of(answers.Split);
        var before = active.FirstOrDefault(row => row.Kind == kind);
        var start = await StartAsync(db, person, kind, answers, workouts, cancellationToken);
        return person.Sign(new AiDraftAnswer(
            AiPlans.NameOf(null, kind, answers.Split),
            kind,
            AiPlans.DaysOf(answers.Weekdays),
            PlanRules.BlockWeeks,
            SaidWords(said, answers),
            KnownWords(said, answers, withNotes),
            [.. workouts.Select(workout =>
            {
                var exercises = AiPlans.ExercisesOf(workout.Exercises, week: 1, stepWeeks: [], lighter: false);
                return new AiDraftWorkout(
                    workout.Name, start.Firsts.FirstOrDefault(day => day.WorkoutId == workout.Id)?.On, workout.Minutes, exercises.Sum(exercise => exercise.Sets), exercises);
            })],
            Muscles(workouts, answers, before),
            [
                .. StartLines(start, workouts, person.Today, withNotes),
                .. OnceMade(answers, said, known, before, [.. PlanKinds.Ordered(active).Where(row => row != before)], withNotes),
            ],
            WorthKnowing(workouts, answers, said, withNotes) is { Count: > 0 } lines ? lines : null,
            Saved: false,
            ToUseIt,
            Advice)
        {
            LeftOut = withNotes ? null : ["life events", EasyLeftOut],
        });
    }

    /// <summary>What was said, in the setup's own ids.</summary>
    private sealed record Heard(
        IReadOnlyList<int> Days,
        IReadOnlyList<string> GoEasyOn,
        IReadOnlyList<string> FineAgain,
        int? Minutes,
        string? Goal,
        string? Experience,
        IReadOnlyList<string>? Equipment,
        IReadOnlyList<string>? GrowFirst);

    private static Heard Said(AiDraftAsk ask) => new(
        [.. ask.Days.Select(Day)],
        Find(Areas, "goEasyOn", ask.GoEasyOn),
        Find(Areas, "fineAgain", ask.FineAgain ?? []),
        ask.Minutes,
        ask.Goal is null ? null : Find(Goals, "goal", ask.Goal),
        ask.Experience is null ? null : Find(Levels, "experience", ask.Experience),
        ask.Equipment is null ? null : Find(Gear, "equipment", ask.Equipment),
        ask.GrowFirst is null ? null : Find(Picks, "growFirst", ask.GrowFirst));

    /// <summary>A day by its name or the start of it, one or many: "Tuesday", "tues", "Weds", "thursdays".</summary>
    private static int Day(string? said)
    {
        var word = Plain(said);
        string[] starts = [.. new[] { word, word.TrimEnd('s') }.Where(start => start.Length >= 3)];
        var day = Array.FindIndex(AiPlans.DayNames, name => starts.Any(start => name.StartsWith(start, StringComparison.OrdinalIgnoreCase)));
        return day >= 0 ? day : throw NotOne("days", said, AiPlans.DayNames);
    }

    private static IReadOnlyList<string> Find(IReadOnlyList<Choice> choices, string name, IEnumerable<string> said) => [.. said.Select(word => Find(choices, name, word)).Distinct()];

    private static string Find(IReadOnlyList<Choice> choices, string name, string? said)
    {
        var word = Plain(said);
        return choices.FirstOrDefault(choice => word == Plain(choice.Id) || word == Plain(choice.Words) || word + "s" == Plain(choice.Words))?.Id
            ?? throw NotOne(name, said, choices.Select(choice => choice.Words).Distinct());
    }

    private static string Plain(string? word) => (word ?? "").Trim().ToLowerInvariant().Replace('-', ' ');

    private static McpException NotOne(string name, string? said, IEnumerable<string> choices) =>
        new($"`{name}` can't be \"{said}\". Use one of these: {string.Join(", ", choices)}.");

    /// <summary>The setup's answers, with what wasn't said from Gym Bro. What neither has is asked for, all of it at once.</summary>
    private static PlanAnswers Answers(Heard said, AiKnown known)
    {
        var training = known.Training;
        var goal = said.Goal ?? known.Goal;
        var missing = new List<string>();
        if (goal is null)
        {
            missing.Add("what the plan is for (`goal`: muscle, strength, fitness or Hyrox)");
        }

        if ((said.Minutes ?? training?.Minutes) is null)
        {
            missing.Add("how long a workout may take (`minutes`)");
        }

        if ((said.Experience ?? training?.Experience) is null)
        {
            missing.Add("how much they have lifted before (`experience`: new, some or experienced)");
        }

        if ((said.Equipment ?? training?.Equipment) is null)
        {
            missing.Add($"what they have to train with (`equipment`: {string.Join(", ", Gear.Select(choice => choice.Words))})");
        }

        if (missing.Count > 0)
        {
            throw new McpException($"Gym Bro doesn't have these yet: {string.Join("; ", missing)}. Ask the person, then call this again with all they said.");
        }

        if (goal == PlanGoals.Hyrox && said.GrowFirst is { Count: > 0 })
        {
            throw new McpException("A Hyrox plan can't grow a muscle first. Leave `growFirst` out, or pick another goal.");
        }

        var (answers, error) = PlanRules.Check(new PlanRequest
        {
            Goal = goal,
            Weekdays = [.. said.Days],
            Minutes = said.Minutes ?? training!.Minutes,
            Experience = said.Experience ?? training!.Experience,
            Equipment = [.. said.Equipment ?? training!.Equipment],
            GoEasy = [.. (training?.GoEasy ?? []).Except(said.FineAgain).Union(said.GoEasyOn)],
            WarmUp = training?.WarmUp,
            CoolDown = training?.CoolDown,
            Priorities = [.. said.GrowFirst ?? training?.Priorities ?? []],
        });
        return answers ?? throw new McpException(
            error == Priorities.Everything ? "Those are all the muscles there are, so nothing would come first. Name fewer in `growFirst`, or leave it empty."
            : error == Priorities.TooMany(TrainingNumbers.Current.Priorities) ? "That's more than `growFirst` takes. Name fewer: the ones that matter most to them."
            : error!);
    }

    private static IReadOnlyList<string> SaidWords(Heard said, PlanAnswers answers)
    {
        var words = new List<string> { answers.Weekdays.Count == 1 ? "1 day a week" : $"{answers.Weekdays.Count} days a week" };
        if (said.Goal is not null)
        {
            words.Add(WordsOf(Goals, answers.Goal));
        }

        if (said.Minutes is not null)
        {
            words.Add(AtMost(answers.Minutes));
        }

        if (said.Experience is not null)
        {
            words.Add(WordsOf(Levels, answers.Experience));
        }

        if (said.Equipment is not null)
        {
            words.Add(KitWords(answers.Equipment));
        }

        if (said.GrowFirst is not null)
        {
            words.Add(GrowLine(answers.Priorities));
        }

        if (said.GoEasyOn.Count > 0)
        {
            words.Add(EasyLine(said.GoEasyOn));
        }

        if (said.FineAgain.Except(answers.GoEasy).ToList() is { Count: > 0 } fine)
        {
            words.Add($"{And(EasyWords(fine))} fine again");
        }

        return words;
    }

    private static IReadOnlyList<string> KnownWords(Heard said, PlanAnswers answers, bool withNotes)
    {
        var words = new List<string>();
        if (said.Goal is null)
        {
            words.Add(WordsOf(Goals, answers.Goal));
        }

        if (said.Minutes is null)
        {
            words.Add(AtMost(answers.Minutes));
        }

        if (said.Experience is null)
        {
            words.Add(WordsOf(Levels, answers.Experience));
        }

        if (said.Equipment is null)
        {
            words.Add(KitWords(answers.Equipment));
        }

        if (said.GrowFirst is null && Growth.Applies(answers.Split) && answers.Priorities is { Count: > 0 })
        {
            words.Add(GrowLine(answers.Priorities));
        }

        if (withNotes && answers.GoEasy.Except(said.GoEasyOn).ToList() is { Count: > 0 } easy)
        {
            words.Add(EasyLine(easy));
        }

        if (answers.WarmUp)
        {
            words.Add("a warm-up before each workout");
        }

        if (answers.CoolDown)
        {
            words.Add("a cool-down after each workout");
        }

        return words;
    }

    /// <summary>The days Train would have the workouts on if the plan started today, life events and races included.</summary>
    private static async Task<NewPlanStart> StartAsync(
        AppDbContext db, AiPerson person, string kind, PlanAnswers answers, IReadOnlyList<PlanWorkout> workouts, CancellationToken cancellationToken)
    {
        var loads = SideBySide.Loads(kind, workouts, ExerciseCatalog.Current, TrainingNumbers.Current.SideBySide);
        return AppRules.NewPlanStart(new NewPlanFacts(
            person.Today,
            kind,
            answers.Weekdays,
            [.. workouts.Select(workout => workout with { Load = loads[workout.Id].Load })],
            (await LifeEndpoints.ListAsync(db, person.UserId, cancellationToken)).Events));
    }

    /// <summary>When it starts, and why that isn't sooner. Without the notes right a life event or a race isn't named; that there is one shows anyway.</summary>
    private static IEnumerable<string> StartLines(NewPlanStart start, IReadOnlyList<PlanWorkout> workouts, DateOnly today, bool withNotes)
    {
        if (start.Firsts is [var first, ..])
        {
            var date = first.On.ToString("dddd d MMMM", CultureInfo.InvariantCulture);
            yield return $"It starts {(first.On == today ? $"today, {date}," : date)} with {workouts.Single(workout => workout.Id == first.WorkoutId).Name}.";
        }

        if (start.Why.Count > 0)
        {
            yield return withNotes ? string.Join(" ", start.Why) : StartOff;
        }
    }

    private static IReadOnlyList<AiDraftMuscle> Muscles(IReadOnlyList<PlanWorkout> workouts, PlanAnswers answers, TrainingPlan? before)
    {
        static int Whole(decimal sets) => (int)Math.Round(sets, MidpointRounding.AwayFromZero);
        var now = before is null ? null : SetsAcross.AWeek(PlanWorkouts.Parse(before.Workouts), before.Weekdays.Length, ExerciseCatalog.Current).ToDictionary(item => item.Muscle, item => Whole(item.Sets));
        return
        [
            .. SetsAcross.AWeek(workouts, answers.Weekdays.Count, ExerciseCatalog.Current)
                .Select(item => new AiDraftMuscle(Words(item.Muscle), now?[item.Muscle], Whole(item.Sets)))
                .Where(item => item.Draft > 0 || item.Now > 0),
        ];
    }

    /// <summary>What making this plan changes, a sentence each.</summary>
    private static IReadOnlyList<string> OnceMade(
        PlanAnswers answers, Heard said, AiKnown known, TrainingPlan? before, IReadOnlyList<TrainingPlan> beside, bool withNotes)
    {
        var lines = new List<string>();
        if (before is not null)
        {
            lines.Add($"It takes over from {AiPlans.NameOf(before.Name, before.Kind, before.Split)}, which moves to Past plans with its history.");
        }

        if (beside.Count > 0)
        {
            lines.Add($"It runs beside {And([.. beside.Select(row => AiPlans.NameOf(row.Name, row.Kind, row.Split))])}.");
        }

        if (Changes(answers, said, known.Training, withNotes) is { Count: > 0 } changes)
        {
            lines.Add($"Your training, which the next plan starts from, will say {And(changes)}.");
        }

        return lines;
    }

    private static List<string> Changes(PlanAnswers answers, Heard said, TrainingSettings? training, bool withNotes)
    {
        var changes = new List<string>();
        if (answers.Minutes != training?.Minutes)
        {
            changes.Add(AtMost(answers.Minutes));
        }

        if (answers.Experience != training?.Experience)
        {
            changes.Add(WordsOf(Levels, answers.Experience));
        }

        if (!Same(answers.Equipment, training?.Equipment))
        {
            changes.Add(KitWords(answers.Equipment));
        }

        if (!Same(answers.Priorities, training?.Priorities))
        {
            changes.Add(GrowLine(answers.Priorities));
        }

        // Without the notes right it names only what was said here: whether an area was there before is what's switched off.
        var easy = withNotes ? answers.GoEasy : said.GoEasyOn;
        if (withNotes ? !Same(easy, training?.GoEasy) : easy.Count > 0)
        {
            changes.Add(easy.Count > 0 ? EasyLine(easy) : "nothing to go easy on");
        }

        return changes;
    }

    private static List<string> WorthKnowing(IReadOnlyList<PlanWorkout> workouts, PlanAnswers answers, Heard said, bool withNotes)
    {
        var lines = new List<string>();
        if (Unmet(workouts, answers) is { Count: > 0 } unmet)
        {
            // Without the notes right, a muscle that only an area Gym Bro has leaves out would give the area away.
            var hidden = withNotes ? [] : answers.GoEasy.Except(said.GoEasyOn).ToList();
            if (hidden.Count > 0)
            {
                var open = answers with { GoEasy = said.GoEasyOn };
                unmet = [.. unmet.Intersect(Unmet(PlanGenerator.Generate(open, ExerciseCatalog.Current), open))];
            }

            if (unmet.Count > 0)
            {
                var limits = withNotes || said.GoEasyOn.Count > 0 ? "what they have, what they go easy on and the time" : "what they have and the time";
                lines.Add($"Nothing in it trains {And([.. unmet.Select(Words)])} as a main muscle: no exercise fits {limits}.");
            }
        }

        // An area only Gym Bro has makes it start easy too. Without the notes right, that would give the area away.
        if (answers.EaseIn && (withNotes || answers.Experience == Experience.New || said.GoEasyOn.Count > 0))
        {
            lines.Add("It starts easy: the sets in the opening block stop further from the limit.");
        }

        return lines;
    }

    /// <summary>What was to grow first and has no exercise of its own in the plan.</summary>
    private static IReadOnlyList<string> Unmet(IReadOnlyList<PlanWorkout> workouts, PlanAnswers answers) =>
        Growth.Applies(answers.Split) ? Growth.Unmet(workouts, answers.Priorities, ExerciseCatalog.Current) : [];

    private static bool Same(IReadOnlyList<string>? one, IReadOnlyList<string>? other) => (one ?? []).ToHashSet().SetEquals(other ?? []);

    private static string AtMost(int minutes) => $"{minutes} min at most";

    private static string KitWords(IEnumerable<string> equipment) => And(GearWords(equipment));

    private static string GrowLine(IReadOnlyList<string>? picks) => picks is { Count: > 0 } ? $"{And(GrowWords(picks))} first" : "every muscle alike";

    private static string EasyLine(IEnumerable<string> joints) => $"easy on {And(EasyWords(joints))}";

    private static string And(IReadOnlyList<string> items) => items.Count < 2 ? string.Concat(items) : $"{string.Join(", ", items.SkipLast(1))} and {items[^1]}";

    /// <summary>"lower-back" as "lower back".</summary>
    private static string Words(string id) => id.Replace('-', ' ');

    private static string WordsOf(IReadOnlyList<Choice> choices, string id) => choices.FirstOrDefault(choice => choice.Id == id)?.Words ?? Words(id);
}
