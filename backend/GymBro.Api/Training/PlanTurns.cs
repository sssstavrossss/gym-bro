using GymBro.Api.Data;
using Microsoft.EntityFrameworkCore;

namespace GymBro.Api.Training;

/// <summary>
/// A workout done or skipped at a place of the sequence, and whose turn it took when that's another's: a swap, or a
/// plan day copied in. <paramref name="Order"/> is the order the plan had when it was done, null when that isn't known.
/// </summary>
public sealed record TurnTaken(int Place, Guid WorkoutId, Guid? TurnId = null, PlanOrder? Order = null);

/// <summary>
/// The order a plan's workouts take <paramref name="Turns"/> in at one time, with the ones it has dropped where they were.
/// <paramref name="Trains"/> says what each workout it had then trains: a split can have two that train the same (Push A
/// and Push B), and only from some days a week. It's empty for your own workouts, which train what you gave them.
/// </summary>
public sealed record PlanOrder(IReadOnlyList<Guid> Turns, IReadOnlyDictionary<Guid, string> Trains)
{
    public static PlanOrder Of(TrainingPlan plan) => Of(plan.Split, PlanWorkouts.Parse(plan.Workouts), plan.TurnOrder);

    public static PlanOrder Of(PlanContent content) => Of(content.Split, content.Workouts, content.TurnOrder ?? []);

    private static PlanOrder Of(string split, IReadOnlyList<PlanWorkout> workouts, IReadOnlyList<Guid> dropped)
    {
        List<Guid> ids = [.. workouts.Select(item => item.Id)];
        return new(PlanTurns.Merge(ids, dropped), PlanGenerator.TemplatesOf(split, ids));
    }

    /// <summary>The first of these <paramref name="turns"/> that trains what <paramref name="id"/> <paramref name="trained"/>, else <paramref name="id"/>.</summary>
    public Guid Alike(Guid id, IReadOnlyDictionary<Guid, string> trained, IEnumerable<Guid> turns) =>
        trained.GetValueOrDefault(id) is { } trains ? turns.FirstOrDefault(each => Trains.GetValueOrDefault(each) == trains, id) : id;
}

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

    public static IReadOnlyList<Guid> OrderOf(TrainingPlan plan) => PlanOrder.Of(plan).Turns;

    /// <summary>
    /// The turns after the workouts <paramref name="taken"/>, in the order they were done: of two at one place (both
    /// started before the first was sent) the later one took it. One the plan has dropped counts as the one left that
    /// trains the same, when there is one: with Push B gone, its turn was a Push's. What a dropped one trained is in the
    /// <paramref name="versions"/> of the plan that had it.
    /// </summary>
    public static PlanTurns Of(PlanOrder now, IEnumerable<TurnTaken> taken, IEnumerable<PlanOrder?>? versions = null)
    {
        var order = now.Turns;
        var done = taken.Where(item => order.Contains(item.WorkoutId)).ToList();
        IReadOnlyDictionary<Guid, string>? trained = null;
        var instead = new Dictionary<Guid, Guid>();
        PlanOrder? had = null;
        TurnTaken? last = null;
        Guid? turn = null;
        foreach (var item in done.GroupBy(item => item.Place).OrderBy(place => place.Key).Select(place => place.Last()))
        {
            var next = After(order, turn).ToList();
            Guid Left(Guid id) => now.Trains.ContainsKey(id) ? id : now.Alike(id, trained ??= TrainedIn(versions ?? []), next);
            instead = Moved(instead, next, had, item.Order);
            had = item.Order ?? had;
            var workout = Left(item.WorkoutId);
            var takes = item.TurnId is { } id && order.Contains(id) ? Left(id) : workout;
            // It passed over the turns of the order it was done in, which an edit since may have changed.
            var then = item.Order?.Turns is { } was && was.Contains(takes) && (turn is not { } from || was.Contains(from)) ? was : order;
            var passed = After(then, turn).TakeWhile(each => each != takes).ToList();
            // It missed the turn it was to come in, and comes in this one: the one passed over isn't owed a turn for it.
            var late = passed.Any(each => instead.GetValueOrDefault(each, each) == workout);
            passed.ForEach(each => instead.Remove(each));

            var offered = instead.GetValueOrDefault(takes, takes);
            instead.Remove(takes);
            if (workout != offered && !late)
            {
                // The one passed over comes where this one would have.
                var due = instead.Where(pair => pair.Value == workout).Select(pair => (Guid?)pair.Key).FirstOrDefault() ?? workout;
                instead.Remove(due);
                if (due != offered)
                {
                    instead[due] = offered;
                }
            }

            (last, turn) = (item, takes);
        }

        return new(order, last?.Place, turn, Moved(instead, After(order, turn), had, now));
    }

    /// <summary>What each workout of these versions trained.</summary>
    private static IReadOnlyDictionary<Guid, string> TrainedIn(IEnumerable<PlanOrder?> versions) =>
        versions.OfType<PlanOrder>().SelectMany(version => version.Trains).DistinctBy(pair => pair.Key).ToDictionary();

    /// <summary>
    /// The workouts still to come in another's turn once the plan <paramref name="has"/> other ones than it
    /// <paramref name="had"/> (the days changed): each in the next of the <paramref name="turns"/> that trains the same as
    /// the one it was to come in, which can be one the change brought.
    /// </summary>
    private static Dictionary<Guid, Guid> Moved(Dictionary<Guid, Guid> instead, IEnumerable<Guid> turns, PlanOrder? had, PlanOrder? has)
    {
        if (instead.Count == 0 || had is null || has is null || had.Trains.Keys.ToHashSet().SetEquals(has.Trains.Keys))
        {
            return instead;
        }

        var coming = turns.ToList();
        var moved = new Dictionary<Guid, Guid>();
        foreach (var turn in coming.Where(instead.ContainsKey))
        {
            moved.TryAdd(has.Alike(turn, had.Trains, coming), instead[turn]);
        }

        return moved;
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
        var order = PlanOrder.Of(plan);
        var ids = order.Turns.Select(id => (Guid?)id).ToList();
        var taken = await db.WorkoutSessions
            .Where(row => row.UserId == plan.UserId && ids.Contains(row.PlanWorkoutId) && row.SequencePosition != null)
            .OrderBy(row => row.LocalDate).ThenBy(row => row.CreatedAt)
            .Select(row => new { Place = row.SequencePosition!.Value, WorkoutId = row.PlanWorkoutId!.Value, row.PlanTurnId, row.PlanVersion })
            .ToListAsync(cancellationToken);
        var orders = await OrdersAsync(db, plan, taken.Select(row => (row.PlanTurnId, row.PlanVersion)), cancellationToken);
        return Of(order, taken.Select(row => new TurnTaken(row.Place, row.WorkoutId, row.PlanTurnId, orders.GetValueOrDefault(row.PlanVersion ?? 0))), orders.Values);
    }

    /// <summary>
    /// The order the plan had in each version its workouts were <paramref name="done"/> from, by its number, and in the
    /// others when those don't say what a dropped workout trained. It only matters to a swap and once the plan has
    /// dropped a workout, so without either there are none.
    /// </summary>
    public static async Task<IReadOnlyDictionary<int, PlanOrder?>> OrdersAsync(
        AppDbContext db, TrainingPlan plan, IEnumerable<(Guid? TurnId, int? Version)> done, CancellationToken cancellationToken)
    {
        var rows = done.ToList();
        if (plan.TurnOrder.Length == 0 && rows.All(row => row.TurnId is null))
        {
            return new Dictionary<int, PlanOrder?>();
        }

        var numbers = rows.Select(row => row.Version).OfType<int>().Distinct().ToList();
        var versions = db.TrainingPlanVersions.AsNoTracking().Where(row => row.UserId == plan.UserId && row.PlanId == plan.Id);
        var orders = new Dictionary<int, PlanOrder?>();
        await ReadAsync(versions.Where(row => numbers.Contains(row.Number)));
        // A swap sent after the days changed is from the version since, which doesn't have the workout whose turn it took.
        if (plan.Split != Splits.Custom && rows.Any(row => row.TurnId is { } id && plan.TurnOrder.Contains(id) && !orders.Values.Any(order => order?.Trains.ContainsKey(id) == true)))
        {
            await ReadAsync(versions.Where(row => !numbers.Contains(row.Number)));
        }

        return orders;

        async Task ReadAsync(IQueryable<TrainingPlanVersion> some)
        {
            foreach (var row in await some.Select(row => new { row.Number, row.Content }).ToListAsync(cancellationToken))
            {
                orders[row.Number] = PlanRecord.Parse(row.Content) is { } content ? PlanOrder.Of(content) : null;
            }
        }
    }
}
