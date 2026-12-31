using System.ComponentModel;
using GymBro.Api.Data;
using GymBro.Api.Endpoints;
using GymBro.Api.Training;
using Microsoft.EntityFrameworkCore;
using ModelContextProtocol;

namespace GymBro.Api.Ai;

/// <summary>One exercise to swap for another, as the person said it.</summary>
public sealed record AiSwapAsk(
    [property: Description("The exercise to take out.")] string From,
    [property: Description("The exercise to put in: its name, or a few words of it.")] string To,
    [property: Description("The one workout to swap it in, by its name. Leave it out for every workout that has the exercise.")] string? Workout = null);

/// <summary>A swap that was made. <paramref name="In"/> names the workouts when the old exercise stays in another.</summary>
public sealed record AiSwapped(string From, string To, IReadOnlyList<string>? In);

/// <summary>An exercise that fits. <paramref name="AlreadyIn"/> names the workouts that have it already.</summary>
public sealed record AiSwapOption(string Name, IReadOnlyList<string>? AlreadyIn);

public sealed record AiSwapsAnswer(
    string Exercise,
    string? Plan,
    IReadOnlyList<string>? In,
    IReadOnlyList<string>? EasyOn,
    IReadOnlyList<AiSwapOption> SameMovement,
    IReadOnlyList<AiSwapOption> SameMuscle,
    string ToSwap) : AiAnswer;

/// <summary>
/// Swapping an exercise by talking, for a connected AI (README → Connected AIs): what fits instead, and the swaps in a
/// drafted plan. The swap itself is the app's own (<see cref="PlanSwaps"/>), and so is what fits (<see cref="Swaps"/>).
/// </summary>
public static class AiSwaps
{
    internal const string NoPlan = "No Gym or Hybrid plan is running, so there's nothing to swap an exercise in.";

    private const string InTheDraft = "Nothing changed. Once they pick one, call draft_plan again with everything said so far and this swap in `swaps`.";

    private const string InThePlan = "Nothing changed. Once they pick one, call prepare_swap with it.";

    private const string InGymBro = "Nothing changed. Once they pick one, they swap it in Gym Bro: in Train, open the workout from the plan and tap Swap on the exercise.";

    /// <summary>
    /// A plan with the swaps in it. <paramref name="InsteadOf"/> has the exercise each new one stands in for, and
    /// <paramref name="Says"/> what couldn't be swapped, and why.
    /// </summary>
    internal sealed record Swapping(
        IReadOnlyList<PlanWorkout> Workouts, IReadOnlyDictionary<(Guid Workout, string Exercise), string> InsteadOf, IReadOnlyList<string> Says)
    {
        /// <summary>The name of the exercise one in a workout stands in for, or null for one that was there all along.</summary>
        public string? InsteadOfIn(Guid workout, string exercise) => InsteadOf.GetValueOrDefault((workout, exercise)) is { } was ? AiWorkouts.ExerciseName(was) : null;
    }

    /// <summary>Whether the swaps can be read at all. What they name is looked up later.</summary>
    internal static void Check(IReadOnlyList<AiSwapAsk?> asks)
    {
        if (asks.Count > AiLimits.SwapsAtOnce)
        {
            throw new McpException($"Up to {AiLimits.SwapsAtOnce} swaps fit at once. They can change the rest in Gym Bro once these are saved.");
        }

        if (asks.Any(ask => new[] { ask?.From, ask?.To, ask?.Workout ?? "-" }.Any(name => string.IsNullOrWhiteSpace(name) || name.Length > ExerciseMatcher.MaxNameLength)))
        {
            throw new McpException("Each swap needs the name of the exercise to take out in `from`, and of the one to put in in `to`.");
        }
    }

    /// <summary>The swaps one after the other, so that a later one can swap what an earlier one brought in.</summary>
    internal static Swapping Apply(IReadOnlyList<PlanWorkout> workouts, IReadOnlyList<AiSwapAsk> asks, PlanAnswers answers)
    {
        Check(asks);
        var library = ExerciseCatalog.Current;
        var insteadOf = new Dictionary<(Guid Workout, string Exercise), string>();
        var says = new List<string>();
        foreach (var ask in asks)
        {
            var places = ask.Workout is null ? workouts : Places(ask.Workout, workouts);
            var meant = Meant(ask.From, places);
            if (meant.Count == 0)
            {
                says.Add($"{(ask.Workout is null ? "It" : places[0].Name)} has no {AiExercises.Called(ask.From)}, so there was nothing to swap.");
                continue;
            }

            var from = meant is [var one] ? library.Find(one)! : throw AiExercises.Which(ask.From, meant);
            var to = AiExercises.ForSwap(ask.To, from, answers);
            if (to.Id == from.Id)
            {
                throw new McpException($"\"{ask.From.Trim()}\" and \"{ask.To.Trim()}\" are both {from.Name} in Gym Bro. Ask what they want instead.");
            }

            // A plan they brought in can have heavy sets of one and lighter ones after. Which of them is theirs to pick.
            var once = places.Where(workout => PlanSwaps.Has(workout, from.Id)).ToLookup(workout => workout.Exercises.Count(item => item.ExerciseId == from.Id) == 1);
            if (Names(once[false]) is { Count: > 0 } more)
            {
                says.Add($"{AiPlanDrafts.And(more)} {(more.Count == 1 ? "has" : "have")} {from.Name} more than once, so they pick which one in Gym Bro.");
            }

            var had = once[true].ToLookup(workout => PlanSwaps.Has(workout, to.Id));
            if (Names(had[true]) is { Count: > 0 } both)
            {
                says.Add(both is [var it] ? $"{it} already has {to.Name}, so it keeps {from.Name}." : $"{AiPlanDrafts.And(both)} already have {to.Name}, so they keep {from.Name}.");
            }

            (workouts, var swapped) = PlanSwaps.Swap(workouts, [.. had[false].Select(workout => workout.Id)], from, to, answers, library);
            if (Names(had[false].Where(workout => !swapped.Contains(workout.Id))) is { Count: > 0 } kept)
            {
                says.Add($"{AiPlanDrafts.And(kept)} {(kept.Count == 1 ? "keeps" : "keep")} {from.Name}: Gym Bro puts it there for what should grow first.");
            }

            foreach (var id in swapped)
            {
                var first = insteadOf.Remove((id, from.Id), out var before) ? before : from.Id;
                if (first != to.Id)
                {
                    insteadOf[(id, to.Id)] = first;
                }
            }
        }

        return new(workouts, insteadOf, says);
    }

    /// <summary>The swaps as the card lists them, in the plan's order.</summary>
    internal static IReadOnlyList<AiSwapped> Made(Swapping swaps) =>
    [
        .. swaps.Workouts
            .SelectMany(workout => workout.Exercises.Select(item => (workout.Name, To: item.ExerciseId, From: swaps.InsteadOf.GetValueOrDefault((workout.Id, item.ExerciseId)))))
            .Where(item => item.From is not null)
            .GroupBy(item => (From: item.From!, item.To), item => item.Name)
            .Select(swap => new AiSwapped(
                AiWorkouts.ExerciseName(swap.Key.From),
                AiWorkouts.ExerciseName(swap.Key.To),
                swaps.Workouts.Any(workout => PlanSwaps.Has(workout, swap.Key.From)) ? [.. swap] : null)),
    ];

    /// <summary>What to know about the exercises swapped in. <paramref name="easyOn"/> is what to go easy on, as far as the AI may know it.</summary>
    internal static IEnumerable<string> Notes(Swapping swaps, PlanAnswers answers, IReadOnlyCollection<string> easyOn)
    {
        var kit = EquipmentPresets.KitOf(answers.Equipment);
        foreach (var to in swaps.Workouts.SelectMany(workout => workout.Exercises).Select(item => item.ExerciseId).Where(id => swaps.InsteadOf.Keys.Any(key => key.Exercise == id)).Distinct())
        {
            var exercise = ExerciseCatalog.Current.Find(to)!;
            var core = CoreExercises.All.Where(item => item.Id == to).ToList();
            var loads = core.Count > 0 ? core.SelectMany(item => item.Loads) : CoreExercises.LikelyLoads(exercise, ExerciseCatalog.Current);
            if (loads.Where(easyOn.Contains).Distinct().ToList() is { Count: > 0 } hard)
            {
                var areas = AiPlanDrafts.And(AiPlanDrafts.EasyWords(hard));
                var works = core.Count > 0 ? $"works your {areas} hard" : $"may be hard on your {areas}";
                yield return $"{exercise.Name} {works}, and you asked to go easy on {(hard is [Joints.LowerBack] ? "it" : "them")}.";
            }

            IReadOnlyList<string> needs = core.Count > 0 ? [.. core.SelectMany(item => item.Kit)] : Swaps.KitOf(exercise.Equipment) is { } need ? [need] : [];
            if (needs.Count > 0 && !needs.Any(kit.Contains))
            {
                yield return $"{exercise.Name} needs {KitWord(needs[0])}, and that isn't in the plan's equipment.";
            }
        }
    }

    private static string KitWord(string kit) => kit switch
    {
        Kit.Barbell => "a barbell",
        Kit.Dumbbell => "dumbbells",
        Kit.Kettlebell => "a kettlebell",
        Kit.Cable => "a cable machine",
        Kit.Bar => "a pull-up bar",
        Kit.Stations => "a gym with Hyrox stations",
        _ => "a machine",
    };

    private static IReadOnlyList<PlanWorkout> Places(string name, IReadOnlyList<PlanWorkout> workouts) =>
        Called(name, workouts) is { Count: > 0 } places
            ? places
            : throw new McpException($"There's no workout called \"{name.Trim()}\" in it. It has {AiPlanDrafts.And(Names(workouts))}.");

    /// <summary>The workouts with a name. A plan can have two called the same.</summary>
    internal static IReadOnlyList<PlanWorkout> Called(string name, IReadOnlyList<PlanWorkout> workouts) =>
        [.. workouts.Where(workout => string.Equals(workout.Name, name.Trim(), StringComparison.OrdinalIgnoreCase))];

    internal static IReadOnlyList<string> Names(IEnumerable<PlanWorkout> workouts) => [.. workouts.Select(workout => workout.Name).Distinct()];

    /// <summary>What an exercise can be swapped for, in a draft or in the plan running now. It doesn't have to be in either.</summary>
    public static async Task<AiSwapsAnswer> ReadAsync(
        AppDbContext db, AiPerson person, AiCaller caller, string exercise, IReadOnlyList<string> goEasyOn, string? draft, CancellationToken cancellationToken)
    {
        var withNotes = caller.MaySee(AiRights.Notes);
        var said = AiPlanDrafts.Easy("goEasyOn", goEasyOn);
        var plans = draft is null
            ? await RunningAsync(db, person, cancellationToken)
            : [Drafted(await AiPlanSaves.DraftedAsync(db, person, caller, draft, cancellationToken))];
        var (plan, id) = Find(exercise, plans);
        var answers = plan?.Answers;
        var known = answers is null ? (await AiPlanDrafts.KnownAsync(db, person.UserId, [], cancellationToken)).Training : null;
        var equipment = answers?.Equipment ?? known?.Equipment;
        IReadOnlyList<string> easy = [.. (answers?.GoEasy ?? known?.GoEasy ?? []).Union(said)];
        var item = ExerciseCatalog.Current.Find(id)!;
        var options = Swaps.For(item, ExerciseCatalog.Current, equipment is null ? null : EquipmentPresets.KitOf(equipment), easy);
        IReadOnlyList<string>? In(string of) => Names((plan?.Workouts ?? []).Where(workout => PlanSwaps.Has(workout, of))) is { Count: > 0 } names ? names : null;
        IReadOnlyList<AiSwapOption> Of(string why) => [.. options.Where(option => option.Why == why).Select(option => new AiSwapOption(AiWorkouts.ExerciseName(option.Id), In(option.Id)))];
        return person.Sign(new AiSwapsAnswer(
            item.Name,
            draft is null ? plan?.Name : null,
            In(id),
            AiPlanDrafts.EasyWords(withNotes ? easy : said) is { Count: > 0 } areas ? areas : null,
            Of(Swaps.SameMovement),
            Of(Swaps.SameMuscle),
            draft is not null ? InTheDraft : plan is null ? NoPlan : caller.MaySee(AiRights.Plans) ? InThePlan : InGymBro)
        {
            LeftOut = withNotes ? null : [AiPlanDrafts.EasyLeftOut],
        });
    }

    /// <summary>A plan to look in: one that runs, or a draft, which has no <paramref name="Id"/>.</summary>
    internal sealed record InPlan(Guid? Id, string Name, IReadOnlyList<PlanWorkout> Workouts, PlanAnswers Answers);

    private static InPlan Drafted(AiPlanDrafts.Made made) => new(null, AiPlans.NameOf(null, made.Kind, made.Answers.Split), made.Workouts, made.Answers);

    /// <summary>The plans running now that have exercises to swap.</summary>
    internal static async Task<IReadOnlyList<InPlan>> RunningAsync(AppDbContext db, AiPerson person, CancellationToken cancellationToken) =>
    [
        .. PlanKinds.Ordered(await db.TrainingPlans.AsNoTracking().Active().Where(row => row.UserId == person.UserId).ToListAsync(cancellationToken))
            .Where(row => !PlanKinds.Scratch(row.Kind))
            .Select(row => new InPlan(row.Id, AiPlans.NameOf(row.Name, row.Kind, row.Split), PlanWorkouts.Parse(row.Workouts), PlanRules.AnswersOf(row))),
    ];

    /// <summary>Whether a plan has what a swap takes out, in the workout it names.</summary>
    internal static bool HasIt(InPlan plan, AiSwapAsk ask) =>
        Meant(ask.From, ask.Workout is null ? plan.Workouts : Called(ask.Workout, plan.Workouts)).Count > 0;

    private static IReadOnlyList<string> Meant(string name, IReadOnlyList<PlanWorkout> workouts) =>
        AiExercises.Meant(name, [.. workouts.SelectMany(workout => workout.Exercises).Select(item => item.ExerciseId).Distinct()]);

    /// <summary>The exercise a name means, in the first plan that has it. One no plan has is looked up in the library, for the first plan.</summary>
    private static (InPlan? Plan, string Id) Find(string name, IReadOnlyList<InPlan> plans)
    {
        foreach (var plan in plans)
        {
            var meant = Meant(name, plan.Workouts);
            if (meant.Count > 0)
            {
                return (plan, meant is [var one] ? one : throw AiExercises.Which(name, meant));
            }
        }

        return (plans.FirstOrDefault(), AiExercises.InLibrary(name));
    }
}
