using GymBro.Api.Data;
using Microsoft.EntityFrameworkCore;

namespace GymBro.Api.Training;

/// <summary>
/// A workout done or skipped at a place of the sequence, and whose turn it took when that's another's: a swap, or a
/// plan day copied in. <paramref name="Order"/> is the order the plan had when it was done, null when that isn't known.
/// </summary>
public sealed record TurnTaken(int Place, Guid WorkoutId, Guid? TurnId = null, IReadOnlyList<Guid>? Order = null);

/// <summary>
/// Whose turn it is in a plan (docs/training.md → Where the plan is), worked out from the workouts done and skipped.
/// <see cref="Order"/> is the plan's workouts in the order they take turns, with the ones it has dropped where they
/// were. <see cref="Last"/> is whose turn was taken last, at <see cref="LastPosition"/>; both are null before the first.
/// <see cref="Instead"/> names the workouts still to come in another's turn, by that turn: the one a swap left over.
/// The app's lib/turns.ts keeps the same rules, and both check shared/plan-turns.cases.json.
/// </summary>
public sealed record PlanTurns(IReadOnlyList<Guid> Order, int? LastPosition, Guid? Last, IReadOnlyDictionary<Guid, Guid> Instead)
{
    /// <summary>
    /// The turns of the workouts a plan <paramref name="has"/>, with those of <paramref name="before"/> it has dropped
    /// each kept just before the one that followed it.
    /// </summary>
    public static IReadOnlyList<Guid> Merge(IReadOnlyList<Guid> has, IReadOnlyList<Guid> before)
    {
        var order = has.ToList();
        var shared = before.ToList().FindIndex(order.Contains);
        for (var step = 1; shared >= 0 && step < before.Count; step++)
        {
            var at = (shared - step + before.Count) % before.Count;
            if (!order.Contains(before[at]))
            {
                order.Insert(order.IndexOf(before[(at + 1) % before.Count]), before[at]);
            }
        }

        return order;
    }

    /// <summary>
    /// What a plan stores of its order (<see cref="TrainingPlan.TurnOrder"/>) once it <paramref name="has"/> these
    /// workouts: nothing until it has dropped one. <paramref name="listed"/> is what it has with the ones the edit took
    /// off where they stood, when the edit says: those keep that turn.
    /// </summary>
    public static Guid[] Kept(IReadOnlyList<Guid> has, IReadOnlyList<Guid> before, IReadOnlyList<Guid>? listed = null)
    {
        if (listed is not null)
        {
            before = Merge([.. listed.Where(id => has.Contains(id) || before.Contains(id)).Distinct()], before);
        }

        var order = Merge(has, before);
        return order.Count > has.Count ? [.. order] : [];
    }

    public static IReadOnlyList<Guid> OrderOf(TrainingPlan plan) =>
        Merge([.. PlanWorkouts.Parse(plan.Workouts).Select(item => item.Id)], plan.TurnOrder);

    public static IReadOnlyList<Guid> OrderOf(PlanContent content) =>
        Merge([.. content.Workouts.Select(item => item.Id)], content.TurnOrder ?? []);

    /// <summary>
    /// The turns after the workouts <paramref name="taken"/>, in the order they were done: of two at one place (both
    /// started before the first was sent) the later one took it.
    /// </summary>
    public static PlanTurns Of(IReadOnlyList<Guid> order, IEnumerable<TurnTaken> taken)
    {
        var instead = new Dictionary<Guid, Guid>();
        TurnTaken? last = null;
        Guid? turn = null;
        foreach (var item in taken.Where(item => order.Contains(item.WorkoutId)).GroupBy(item => item.Place).OrderBy(place => place.Key).Select(place => place.Last()))
        {
            var takes = item.TurnId is { } id && order.Contains(id) ? id : item.WorkoutId;
            // It passed over the turns of the order it was done in, which an edit since may have changed.
            var then = item.Order is { } was && was.Contains(takes) && (turn is not { } from || was.Contains(from)) ? was : order;
            var passed = After(then, turn).TakeWhile(each => each != takes).ToList();
            // It missed the turn it was to come in, and comes in this one: the one passed over isn't owed a turn for it.
            var late = passed.Any(each => instead.GetValueOrDefault(each, each) == item.WorkoutId);
            passed.ForEach(each => instead.Remove(each));

            var offered = instead.GetValueOrDefault(takes, takes);
            instead.Remove(takes);
            if (item.WorkoutId != offered && !late)
            {
                // The one passed over comes where this one would have.
                var due = instead.Where(pair => pair.Value == item.WorkoutId).Select(pair => (Guid?)pair.Key).FirstOrDefault() ?? item.WorkoutId;
                instead.Remove(due);
                if (due != offered)
                {
                    instead[due] = offered;
                }
            }

            (last, turn) = (item, takes);
        }

        return new(order, last?.Place, turn, instead);
    }

    /// <summary>The workouts to come, first to last and without end: those of <paramref name="has"/>, when there are any.</summary>
    public IEnumerable<Guid> Coming(IReadOnlyCollection<Guid> has)
    {
        var turns = After(Order, Last).ToList();
        // Once round, every workout that was to come in another's turn has.
        foreach (var turn in turns)
        {
            if (Instead.GetValueOrDefault(turn, turn) is var workout && has.Contains(workout))
            {
                yield return workout;
            }
        }

        var round = turns.Where(has.Contains).ToList();
        while (round.Count > 0)
        {
            foreach (var workout in round)
            {
                yield return workout;
            }
        }
    }

    /// <summary>Every turn once, from the one after <paramref name="turn"/> round to it, or from the first.</summary>
    private static IEnumerable<Guid> After(IReadOnlyList<Guid> order, Guid? turn)
    {
        var at = turn is { } id ? order.ToList().IndexOf(id) + 1 : 0;
        return order.Skip(at).Concat(order.Take(at));
    }

    /// <summary>
    /// The plan's turns as its workouts say. A new split or Start the block again gives the workouts new ids, so the
    /// turns start again at the first one.
    /// </summary>
    public static async Task<PlanTurns> ReadAsync(AppDbContext db, TrainingPlan plan, CancellationToken cancellationToken)
    {
        var order = OrderOf(plan);
        var ids = order.Select(id => (Guid?)id).ToList();
        var taken = await db.WorkoutSessions
            .Where(row => row.UserId == plan.UserId && ids.Contains(row.PlanWorkoutId) && row.SequencePosition != null)
            .OrderBy(row => row.LocalDate).ThenBy(row => row.CreatedAt)
            .Select(row => new { Place = row.SequencePosition!.Value, WorkoutId = row.PlanWorkoutId!.Value, row.PlanTurnId, row.PlanVersion })
            .ToListAsync(cancellationToken);
        var orders = await OrdersAsync(db, plan, taken.Select(row => (row.PlanTurnId, row.PlanVersion)), cancellationToken);
        return Of(order, taken.Select(row => new TurnTaken(row.Place, row.WorkoutId, row.PlanTurnId, orders.GetValueOrDefault(row.PlanVersion ?? 0))));
    }

    /// <summary>
    /// The order the plan had in each version its workouts were <paramref name="done"/> from, by its number. It only
    /// matters to a swap, so without one there are none.
    /// </summary>
    public static async Task<IReadOnlyDictionary<int, IReadOnlyList<Guid>?>> OrdersAsync(
        AppDbContext db, TrainingPlan plan, IEnumerable<(Guid? TurnId, int? Version)> done, CancellationToken cancellationToken)
    {
        var rows = done.ToList();
        if (rows.All(row => row.TurnId is null))
        {
            return new Dictionary<int, IReadOnlyList<Guid>?>();
        }

        var numbers = rows.Select(row => row.Version).Distinct().ToList();
        var versions = await db.TrainingPlanVersions.AsNoTracking()
            .Where(row => row.UserId == plan.UserId && row.PlanId == plan.Id && numbers.Contains(row.Number))
            .Select(row => new { row.Number, row.Content })
            .ToListAsync(cancellationToken);
        return versions.ToDictionary(row => row.Number, row => PlanRecord.Parse(row.Content) is { } content ? OrderOf(content) : null);
    }
}
